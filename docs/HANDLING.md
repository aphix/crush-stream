# Handling

How cars drive, what each class is like, the arcade ↔ realistic slider, and how damage changes driving.
Code: `src/game/vehicle/vehicle-classes.ts` (data, slider, damage grading), `src/game/vehicle/car-drive.ts` (`applyDrive`,
`DriverSeat`), `src/game/vehicle/drive-input.ts` (keyboard / pad feel). Tests: `vehicle-classes.test.ts`,
`drive-input.test.ts`, `gamepad.test.ts`. Every control: [`CONTROLS.md`](CONTROLS.md).

Reverse steers like a real car: holding A while backing swings the tail left.

## Classes

Pace follows the ground. On pavement muscle > sedan > hatchback, SUV > truck > monster, the monster at least 15 % off a muscle's lap
on the open paved courses; on loose ground the truck's and the monster's tyres put them ahead and the road cars fall back, so a
lobby of mixed picks is fair on the mixed courses. Mass and durability stay each class's own: pace is the lever.

| Class | Body | Mass | Top | Gears | Turn (rad/s) | Grip (m/s²) | Brake (m/s²) | Drift | Durability | Tyre |
|---|---|---|---|---|---|---|---|---|---|---|
| Sedan | sedan | 1400 kg | 200 km/h | 5 | 1.55 | 39 | 28 | 0.35 | 1.0 | road |
| Hatchback | hatchback | 1390 kg | 192 km/h | 5 | 1.55 | 40.5 | 28 | 0.3 | 0.95 | road |
| SUV | wagon | 1990 kg | 190 km/h | 5 | 1.42 | 37 | 27 | 0.25 | 1.2 | road |
| Muscle | coupe | 1650 kg | 215 km/h | 5 | 1.36 | 35.5 | 26 | 0.85 | 1.15 | road |
| Truck | pickup | 2100 kg | 175 km/h | 4 | 1.40 | 35 | 27 | 0.25 | 1.25 | all-terrain |
| Monster | pickup on big wheels, lifted body | 2900 kg | 160 km/h | 4 | 0.90 | 30 | 26 | 0.20 | 1.7 | mud |
| Police | the sedan's drive on the police body | 1400 kg | 200 km/h | 5 | 1.55 | 39 | 28 | 0.35 | 1.3 (AI units only) | road |

**Tyres** (`TYRES`, `vehicle-classes.ts`): one rule for every class. Paved ground (`Surface.paved`: asphalt, concrete, cobbles) reads
as it is for every tyre, since each class's figures were sourced on asphalt on its own tyre. On loose ground (dirt, gravel, grass,
sand, mud) the tyre multiplies the surface's grip and rolls at no less than its rolling-resistance floor: road ×0.9 and Crr 0.45,
all-terrain ×1.15, mud ×1.4 (class-pace research, 2026-10-30: dirt cornering on a road tyre 0.50–0.65 of its pavement grip, on an
all-terrain 0.75–0.90, on a monster's as on pavement or better; a road car holds 0.60–0.75 of its top on dirt). Surface Crr is the
sim's only ground-speed lever (a flat off-road cap was removed for it; [`RACE_DESIGN.md`](RACE_DESIGN.md) § Ground, surfaces, decks), and dirt's 0.05
meets the arcade powers far past every top, so the road tyre's floor is what holds a road car to 0.64–0.78 of its top on loose
ground at the default slider (`terminalSpeed`). A floor, not a multiplier: grass's and sand's Crr are 7–8 times dirt's, and a
multiplier that bit on dirt left a road car crawling on grass. The drive reads the tyre per wheel (`TYRE_GRIP`, `TYRE_ROLL` by
the wheel's surface), the race AI, street traffic (`TrafficBrain.setClass`) and the HUD's brake cue plan with the same (`tyreGrip`, `tyreRoll`).

Solo hot laps (`hotLap`: the hard AI, aggression 0, the second of two laps; the mix is the share of the lap's driven distance on
each surface, shortcuts included), seconds and gap to the best:

| Course (mix) | Muscle | Sedan | Hatch | SUV | Truck | Monster |
|---|---|---|---|---|---|---|
| National Mall (asphalt 100) | 61.99 | 64.50 +4.0 | 65.11 +5.0 | 66.42 +7.1 | 68.42 +10.4 | 73.17 +18.0 |
| Breaker Yard (concrete 100) | 41.29 | 42.24 +2.3 | 42.85 +3.8 | 43.76 +6.0 | 45.64 +10.6 | 49.21 +19.2 |
| City (asphalt 74, concrete 9, cobble 17) | 21.95 | 22.36 +1.9 | 22.39 +2.0 | 22.93 +4.5 | 23.03 +4.9 | 24.48 +11.5 |
| Dam Spine (asphalt 45, concrete 28, gravel 27) | 82.71 | 88.38 +6.9 | 90.62 +9.6 | 91.49 +10.6 | 87.66 +6.0 | 93.25 +12.7 |
| Four Count (asphalt 32, concrete 39, dirt 16, gravel 14) | 91.46 | 95.17 +4.1 | 95.81 +4.8 | 97.69 +6.8 | 91.76 +0.3 | 96.74 +5.8 |
| Oval (asphalt 74, dirt 24 on its shortcut) | 16.91 +1.7 | 17.31 +4.1 | 17.22 +3.6 | 17.73 +6.6 | 16.63 | 17.53 +5.4 |
| Rally (asphalt 46, dirt 10, gravel 20, grass 17, sand 6) | 29.13 +7.6 | 29.41 +8.7 | 29.58 +9.3 | 30.52 +12.8 | 27.07 | 29.50 +9.0 |
| Razor Shelf (dirt 65, gravel 32, cobble 3) | 38.49 +11.0 | 43.53 +25.5 | 44.04 +27.0 | 44.74 +29.0 | 34.68 | 35.71 +3.0 |

Before the tyres every class sat within 6 % of the best on every course, the monster ahead of the sedan, hatchback, SUV and truck on
the paved City and Mall, and the muscle best on Razor Shelf. `class-pace.test.ts` holds the Mall (monster ≥ 15 % off the muscle) and
Razor Shelf (monster within 5 % of the best, muscle at least 10 % off it). `vehicle-classes.test.ts` laps each class on a 313 m paved
loop with two 8 m hairpins and two 24 m sweepers (once the stat budget's: every class within 5 % of the mean): the road-tyred classes
stay within 5 % of their mean, the truck laps behind all of them and the monster at least 20 % off the fastest (measured 28 %); its
straights are too short for the muscle's top to tell.

- **Drift** is how readily boost at full lock kicks the tail out and how long the slide runs before the assist catches it.
- **Mass** sets the launch and brake feel through `gears` / `brake`; collision masses are the shared rig's.
- **Monster truck**: the body and wheels ride a visual lift; masses, hulls and contacts stay at stock height (a deliberate
  visual cheat).
- A police cruiser in the player's slot keeps the sedan's kill limits; only AI police units are tougher.

Fleets cycle slots sedan, hatchback, wagon, coupe (muscle), pickup (truck), monster; slot 0 is the player's pick
(HUD → Driving → Car). Race AI plans with `classStats(id)` and `cornerSpeed(stats, radius, tyreGrip(stats.tyre, surface))`.

## Acceleration

The engine's pull on the driven wheels is the class's launch pull (`ClassStats.launch`, m/s²) until its power is reached, then
constant power (`ClassStats.power`, W/kg) tailing off as 1/wheel-speed through every gear (`enginePull`; masterclass 14:38, gears
"tail off as vehicle speed approaches the next gear's working range"). One power for all gears, so the pull is continuous across a
shift and a road's drag meets it mid-gear, never at a shift's step. The gear buckets (`ClassStats.gears`, each gear's top end as a share
of the class top) are the gauge's, the shift kick's and the AI's. Both rows have an arcade and a realistic figure, lerped by
`HANDLING.realism`; the power is fitted in closed form to the sourced 0–100 km/h with the launch pull kept: t₁₀₀ = power/(2·launch²) +
v₁₀₀²/(2·power). Time to top follows from the law (`timeToTop` in the test); any continuous law pinned to t₁₀₀ has t_top ≤
t₁₀₀·(v_top/v₁₀₀)², so the old "about 2×" top times could not hold. Boost multiplies the pull ×1.55–1.6 and lifts the top ×1.2–1.22,
pulling on in top gear past the class top. In a race, drafting lifts the top a further ×1.02 while it lasts (`DRAFT.top`;
[`RACE_DESIGN.md`](RACE_DESIGN.md) "Drafting"). The fastest a driven car goes is a boosted muscle car in a draft, and `barrier.test.ts`
crashes every hit up to it.

| Class | Gear top ends (× top) | Launch pull, arcade / realistic (m/s²) | Power, arcade / realistic (W/kg) | Knee, arcade / realistic (m/s) |
|---|---|---|---|---|
| Sedan | 0.24 / 0.42 / 0.6 / 0.8 / 1 | 17.2 / 6.9 | 179.7 / 72.2 | 10.4 / 10.5 |
| Muscle | 0.24 / 0.42 / 0.6 / 0.8 / 1 | 20.4 / 9.2 | 230.5 / 104.8 | 11.3 / 11.4 |
| Truck | 0.3 / 0.53 / 0.76 / 1 | 16.3 / 5 | 178.2 / 57.1 | 10.9 / 11.4 |
| Monster | 0.3 / 0.53 / 0.76 / 1 | 17.1 / 8.4 | 243.6 / 123.4 | 14.2 / 14.7 |

**Traction and the driveline.** What the road takes of that pull is the driven axles' traction (`tractionLimit`, by the class's
driveline `ClassStats.drive`: the sedan and its hatchback and wagon bodies front-driven as the sourced Accord is, the muscle coupe and
the police cruiser rear-driven, the truck and the monster locked 4wd). On dry asphalt it is the launch pull at every slider setting:
the sourced launch was driven on real tyres, so their traction is in it already; the boost lifts the cap with the pull (× `boostAccel`,
on every surface), so a boost launch on asphalt grips as it always has. A surface scales that: at the arcade end by the driven
axles' grip alone, at the realistic end by Gillespie's traction-limited acceleration (ch. 2: the static 50/50 split and the longitudinal
transfer a·h/L with the class CG height `ClassStats.cgHeight`) for the layout there against dry asphalt, so a front-driven car loses more
of its launch on a loose surface than a rear-driven one, and a locked 4wd the least. What the engine pulls past the traction spins the
driven wheels (`drive.spinSpeed`, m/s the tread runs ahead of the body; Uncharted 4 15:42–16:55): the body takes exactly the road's
traction while they spin, the excess accelerates the driveline's rotating mass (Gillespie's mass factor, `rotatingShare`, continuous in
wheel speed) and the tyres slow it back to the road on a lift, never in one step. The gauge's gear and revs read the wheels, not the body
(`carGear`, `carRpm`: an upshift comes early on grass, the needle climbs with the spin), the drawn wheels turn at the tread's speed, the
stripes and the squeal read the slip ratio (`drive.spin`), and a spinning axle loses its sideways grip (a front-driven car understeers
under power, a rear-driven one oversteers). Spin rides in the flight block and on the netplay wire (one byte, `NET_VERSION` 25). The
wheels do not spin on a launch from rest on dry asphalt (the cap is the launch pull, above): a burnout there would move every race's
digest, so the grid's revving before green is presentation only (`DeformableCar.gridRev`, RACE_DESIGN's race clock).

Launch targets (`vehicle-classes.test.ts` `LAUNCH`, full throttle at 1/80 s and 1/240 s steps): 0–100 km/h at each end of the slider.
The realistic end is the sourced 0–60 mph read as 0–100 km/h; the arcade end is about × 0.4 of it, the real order kept (muscle and
monster quickest, truck slowest off the line). Time to top is the law's.

| Class | 0–100 km/h, arcade / realistic | Time to top, arcade / realistic (the law's) |
|---|---|---|
| Sedan | 2.45 / 6.1 s | 8.8 / 21.9 s |
| Muscle | 1.95 / 4.3 s | 8.0 / 17.6 s |
| Truck | 2.5 / 7.9 s | 7.0 / 21.8 s |
| Monster | 2 / 4 s | 4.5 / 8.9 s |

| Class | Real vehicle | 0–60 mph | Top speed | Source |
|---|---|---|---|---|
| Sedan | 2018 Honda Accord Sport 2.0T manual | 6.1 s | 201 km/h (governed) | [Car and Driver](https://www.caranddriver.com/reviews/a15078684/2018-honda-accord-sport-20t-manual-test-review/) |
| Muscle | 2018 Ford Mustang GT manual | 4.3 s | 249 km/h (governed) | [Car and Driver](https://www.caranddriver.com/reviews/a14500071/2018-ford-mustang-gt-manual-test-review/) |
| Truck | 2026 Toyota Tacoma TRD Off-Road manual | 7.9 s | 174 km/h (governed) | [Car and Driver](https://www.caranddriver.com/reviews/a70173539/2026-toyota-tacoma-trd-off-road-manual-test/) |
| Monster | Monster Jam truck, ~1500 hp, 12,000 lb | under 4 s (quoted) | 113 km/h | [Monster Jam](https://www.monsterjam.com/en-us/education/fun-facts/), [MotorTrend](https://www.motortrend.com/features/what-is-monster-jam-all-about-monster-truck-racing) |

## Arcade handling

- **Instant response**: pedals and wheel ramp in well under 0.3 s; the yaw rate follows the wheel each slice.
- **Speed-sensitive steering**: lock fades with speed (never under 40 %), and grows from zero through a crawl, so the car
  never pivots on the spot.
- **Slides**: Space at speed with lock kicks the tail out; boost at full lock does it on tail-happy classes. Keep the gas on
  with lock either way and the drift assist holds the body angle while the car carries its speed round. Let go of the
  wheel (a pad stick or the A/D keys released: the steer settles inside ±0.1) with the gas still on and the drift holds
  the angle it has, as long as the body is yawed more than 0.12 rad off its velocity; hands off is a held drift, not a
  catch. The hold is not a switch at the deadband's edge: it fades out over another deadband of stick (`held`), the aim
  moving from the angle held to the angle steered as the stick travels 0.1–0.2 (a switch dropped the yaw rate 80 % in the
  one slice the stick crossed; `drift-hold-fade.test.ts`). Lifting off (the assist catches it in about 0.3 s), touching the
  brake, or steering hard the other way (full opposite lock catches it twice as fast) ends it. Keyboard and pad share the
  rule: a key release slews the wheel to 0 in ~0.14 s, a pad stick springs back inside the same deadband.
- **Graded assists** (masterclass 23:34, "rather than switching your behavior on or off based on a binary condition, try to fade them in or out over some parameter, even if that parameter is time"): none of these but the boost is a switch, and every ramp is a rate per second times `dt`, so it holds at any step.
  - *Drift entry*: the slide a handbrake or a boost asks for is `ebrakeK · ramp((|steer| − 0.15) / 0.35) · ramp((along − 6) / 4)` (handbrake) or `class drift · boostK · ramp((|steer| − 0.6) / 0.3) · ramp((throttle − 0.7) / 0.2) · ramp((along − 10) / 4)` (boost), `ramp` held to 0–1 (`DRIVE.entry*`), the larger of the two; `drive.drift` chases it at 6/s as ever. A gentle input far from the gates gives a gentle slide, full lock at 10 m/s the whole one. A held slide keeps the level it has (the hold rules above).
  - *Yaw handover*: the grip clamp on the yaw rate hands over to the slide's assist across drift 0.05–0.15 (`DRIVE.slideEdge`, `slideSpan`), not at 0.05; the speed hand-back blends in with it.
  - *Handbrake*: `drive.ebrakeK` (0–1) ramps up over `DRIVE.ebrakeIn` (0.08 s) while the handbrake is asked for and down over `ebrakeOut` (0.12 s) after; its drag, turn boost (×1 → ×1.8), the throttle it takes away and the drift it asks for all follow it. The keyboard brake tap asks for the handbrake for 0.04 s after the shortest tap to 0.12 s after a 0.25 s one (`FEEL.tapPulseMin`, `tapPulse`), so a short tap peaks at about half grip and a long one at full. Keyboard steering only, as before; a pad stick or a held Space gets the same ramp.
  - *Boost* (the one switch): `drive.boostK` is 1 while the boost is held with the throttle on and 0 otherwise. A 0.15 s ramp drained it in the air, and the drive then braked a boosted car landing over its unboosted top speed down to that top. The top-speed lift and the thrust multiplier are `1 + (boostTop − 1) · boostK` and `1 + (boostAccel − 1) · boostK`. The driven car's boost meter drains by `boostK`, the engine's loudness law takes `boostK` as its load, the bottle's glow takes it as its level, and the launch stripes scale with it. The AI's own meters drain by their intent. `ebrakeK` and `boostK` are in the flight block (`FLIGHT`).
  - *Drift payout*: a slide that ends with a contact inside the last `BOOST.driftClean` (0.5 s) pays `min(1, quiet / 0.5)` of its charge (it paid all or nothing at 0.5 s). The talk does not ask for the payout to be spread over time, so it still lands in one step.
  - *Tyre bite* (`standingBite`, `vehicle/wheel-bite.ts`): the drive's yaw and its change of velocity count by the best, over the wheels in contact, of two smooth fades, the wheel's *facing* and its *load* (one tyre with purchase drives the car whole, as one wheel down always has, so a wheel brushing another car's side or a wall while the others stand on the floor costs nothing). Facing is the contact normal against the body's up (the wheel's springs run along it): 1 for a tyre standing on a surface, 0 once the surface is edge-on to the tread (a sidewall on the floor under a car on its side, `FLIPPED_UP_Y` = 0.35 of up·world-up on level ground), fading smoothly up to whole at 65° (`BITE_FULL_FACING` = 0.42, a narrow band above the flip line; a tyre on a car's hood reads 0.63 or more). Load is the normal's up component (the share of the car's weight the surface bears): whole from `CLIMB_NY` (0.34, where the contact solver stops treating a face as a floor), nothing on a wall. A car banked with its surface keeps the whole drive however steep (the corkscrew's floor, 59° of bank on a 32° climb, has a normal 0.44 up, so the body's own up·world-up there, 0.44, never mattered), and a car that goes over loses it a little at a time, not all at once at 0.35 as it did.
- **Draft** (race mode only): in the wake of another racer (a 36° cone up to 3 car lengths behind its rear bumper, [`RACE_DESIGN.md`](RACE_DESIGN.md) "Drafting") the top speed is ×1.02, the thrust unchanged.
- **Recovery**: a driven car stuck on its roof or side rights itself after 1.2 s at the arcade end, slower toward mid
  slider; past 0.6 only R rights it. While it lies on its side or roof its tyres give it little or no drive: they bite as far as the
  surface under them carries the car (§ Graded assists, *Tyre bite*), so a truck lying against the arena wall cannot drive itself
  through the 1 m wall at 0.5 m/s it once did (`vehicle/traction.test.ts`).
- **Surface grip** comes from the active `Ground` (`frictionAt`) under each axle, times the class's tyre on loose ground (§ Classes): low front grip loses steering, and low grip under
  the driven axles caps the launch and spins the wheels (§ Acceleration). Tyre FX read `car.drive.spin`, `lock` and `slide`, each 0–1.
- **Ice and snow** (open world). `Ground.setFrost` caps every surface's grip, from 1 down to 0.25 under a full glaze (`ICE_GRIP`) and to 0.35 under deep snow (`SNOW_GRIP`), whichever is worse, in the ground's own table, so a wreck and a loose part glide on it too and no other course knows of it; dry again, the ground reads the shared table and every car drives as before to the bit. The brakes and lift-off braking are near constant, not the tires' doing, so ice takes them down on its own, to 0.4 (`DRIVE.iceBrake`): a sedan stops from 11 m/s in 8 m (dry 2.1), from 20 in 27. A tire's slip counts by the ground's grip in its marks, smoke and squeal. Traffic, patrol cars and the pack are on the same ice and plan for it (`ai/road-grip.ts`): they read the road's grip as it is (`roadNow`), turn the wheel no farther than the tires follow (`easeWheel`), and take turns, braking and slow work by the kerb at down to half the dry figures (`easeNow`). `applyAiDrive` feathers the gas on ice, so their driven wheels never spin; the player's do. A race's brain knows nothing of ice, so a stolen car keeps to the streets while there is any.
- **Speed readouts** read mph when the browser's locale region is the US, km/h everywhere else (`speed-units.ts`); physics
  stays in m/s.

## Air, slopes and springs

- **Slope gravity.** A grounded car feels gravity along the ground: none on the level, it slows a car uphill and speeds it
  downhill.
- **Ground support** (`DeformableCar.integrate`): the ground only pushes up, and at most `SUPPORT` (8 g, `car-air.ts`). The
  body stays on its support (the centre's ground, or the axle chord across a hollow) and climbs at the support's rate; past
  the cap (a ramp's foot at speed, a landing) it sinks into its springs and rises back out no faster than gravity stops it.
- **Takeoff.** Where the ground falls away faster than gravity can follow (v²κ > g), the car leaves it ballistically and is
  `airborne` once its middle is past its wheels' reach (`droop(class)`, half its spring travel). It carries the ground's last
  turn into the air.
- **Flight** (`car-air.ts` `stepAir`): a rigid box under gravity; hull and belly points meet the ground through impulses
  (restitution 0.25 on the body, none for tyres; tyres roll along their tread). No drive or grip in the air; a driven,
  uncrashed car's nose follows its flight path while under 30° off it.
- **Landing** hands the body back to the ground sim when two wheels are within reach and the body is within about 25° of the
  slope, with the touchdown frame already on the ground's pose (`car-support.ts` `landPose`).
- **Wrecks** ride on their masses (`deform-contact.ts` `followGroup`); once the contact window has closed and every hull
  point is clear, `stepAir` flies the wreck and gives it back to its masses on landing, dents kept.
- **Height-aware car contact.** Two cars touch only where their cages' heights overlap by more than `VERTICAL_CLEAR` at the contact
  (`contact/cage-outline.ts` `bandsMeet`, and per outline node in `satCars`). `satCars` places each outline node through both cars'
  full poses at the height where its band meets the other cage's (`deepestIn`), so a pitched car's raised end, which overhangs its
  level plan by up to 0.45 m at 27°, is met where it is (`contact/sat-pose.test.ts`).
- **Resting** (`car-support.ts`): a car under 3 m/s whose pose would put a tyre or its hull under the ground takes the rest
  plane instead, the lowest the middle can stand with every tyre, underside point and bumper corner above its own ground.
- **Ramps are ground and wall by one rule** (`FleetRamps.onFace`): a point stands on a wedge's face while the face is at most
  a tyre's mount height above it, else it is in the wall, which pushes the car out at most 5 cm a slice. An axle straddling
  a wall rides on its lower tyre (`axleGround`, `AXLE_STEP` 0.1 m).

**A tyre pushes whatever it presses**, by one law: its tread's friction moves the thing one way and the car the other, and what a thing takes the road
does not get. A face or a torn part takes at most `MU_TYRE` × the load; a car's top takes what the road would have, the arcade launch pull and all. A car on the world's ground alone, on both axles and both sides, takes none of these paths.

- **On one axle or one side** (`wheel-push.ts` `tipByDrive`): the drive and the brake act where the standing tyres touch, so they also turn the car about its
  middle: the gas lifts the nose, the brake drops it, by at most `MU_TYRE` × the load on those tyres. The gas acts at the driven axle, the handbrake at the
  rear one. On both axles and both sides, and with the foot off, the drive acts at the middle: nothing pitches a car that stands (`wheel-tip.test.ts`).
- **On another car's top** (`wheel-push.ts`): `applyDrive` works against that car's own motion, and that car (a wreck as one body) takes the opposite
  of the drive's change by the load on each wheel. All four tyres on a car leave the road nothing.
- **Against a steep face** (`wheel-face.ts`: a slab, a wall, another car's side): a driven tread pulls its car up the face, out of the engine's own pull
  for that slice, every slice of the step; a braked one rubs both ways; a rolling one does nothing on a slab or a wall and grips a car's side both ways.
  A car's side stops a tyre and never asks it to part: a truck astride a car presses both. It meets the tread only (`meetsTread`), not the tyre's wall:
  a car's tail between a truck's front tyres slides out past them. Only a car whose hubs hang below its body's underside
  (`hubsUnderBody`: a monster truck) reaches a face with its tread; any other meets it with its bumper.
- **On a torn part** (`tyre-fling.ts`): the tread drags the part toward its own speed over the ground: a spinning wheel throws it out behind, a locked one
  takes it along, a rolling one holds it still. The part takes its share of the push `applyDrive` gives the car anyway, so the car moves as without it.
  A clip hears whose tyre it was (`World.partMet`). A popped wheel is not dragged. Props and dummies live in the drawn world and feel no tyre.

**Drawn suspension** (`car-suspension.ts` `Suspension`): one spring and damper per wheel moves only the drawn body (heave,
pitch, roll) and seats each drawn wheel on the ground under its tread. Hulls, masses, contacts, wheels, grip, flight and
landings never read it, so the sim and its digests are the same with or without it. It seats a wheel only on what the
rigid step takes a tyre row from: a wreck's tyre sunk in another wreck's top (`slipsOffTop`) is neither held nor drawn there.
Two packed noses at the same ride height swap which one's tyres read the other's top on micrometres of height, and the
drawn noses flicked 12-19 cm up and down with them. `car-load.ts` `LoadTransfer` adds the
squat, dive and roll of the ground pose's acceleration, capped per class and taken through the body's own spring and damper (the
class's ride frequency, damping ratio 0.7: a pedal or a steering lock builds its few degrees over about 0.4 s, never in a frame or two). It also kicks the pitch at each gear change of the
gauge's gear (`carGear`, a change of the speed's bucket while the wheels are down, not on a spawn or a landing, not within 0.25 s of the last):
a 4 Hz ring, 0.45° of body pitch at the most for an upshift (0.6 of that for a downshift), the nose dipping first, gone in 0.6 s
(masterclass 17:03, "the chassis rocks back and forth during gear changes"). The chase eye rides the pitch like any other
(`RIDE`); the Debug views slider **Impact → Gear-change kick** (`cam.shiftKick`, 0-3, 1 default) scales it, 0 is off.

**Tyres stay under the hood** (`car-suspension.ts` `archStop`, `car-tyre-skin.ts` `TyreSkin`; drawn only): a drawn tyre rises into its arch at most `ARCH_ROOM` (the class's tightest rest clearance, tyre top to skin, less 1 cm: the truck's 53 mm, where its spring stop is 110 mm) before the body lifts over the wheel instead; the monster rides its whole travel and is not held. A crushed hood or fender is held off a standing tyre: every skin vertex that rests over the tyre's upper surface is lifted to stand 5 cm over it (the triangles between held vertices sag under their chords), the surface carried on past its edges at a slope so the hold has no step. The lift is carried up the mesh's edges (`ROW_KEEP`, `SPREAD`): the skin resting above a held vertex rises with it, keeping a tenth of the height they rested apart, so a crushed side keeps its rows in order. With each vertex lifted to its own height alone, the side of a nose that a 64 km/h wall hit crushed back over the front tyres stacked into one band and crossed itself (`car-smooth.test.ts`, crushed normals). The hold only lifts: pushed out along the tyre's radius, the crushed nose went back into the slab it hit (8.5 cm at 78 km/h, `crushed-skin-in-wall.test.ts`). Each hold starts from the skin as last written, so it moves smoothly with the tyre and keeps no history. It is redone when the skin is written or a wheel, or a part under the skin, has moved more than 0.5 mm since the last hold (`WHEEL_SLACK`): a wreck's ride jitters its hubs by under 10 µm on most frames, and redoing the hold for each jitter (re-lift and re-normal the whole skin) cost 131 ms per sim second with Survival's pack of 12 crashed cops. The wheels, hulls, masses and contacts are not read or changed; `tyre-hood.test.ts` and `engine/fleet-tyres.test.ts` measure the drawn tyre tops under the drawn skin through landings, hits and the owner's fleet crash.

The bonnet's hold also keeps it over the parts it folds onto (`TyreSkin.liftOverParts`): the cabin shell's dash and the engine bay (while it shows) are read at their highest vertex per 5 cm plan cell, and a bonnet triangle whose plane stands under one is lifted by the shortfall plus 5 mm, in the same passes as the tyre's sagging triangles (`car-tyre-skin.test.ts`: a hatch's 40 % corner hit at 55, 65 and 70 km/h).

After every lift is found, `TyreSkin.levelLift` carries it to all of a point's neighbours, up, down and sideways, less `LEVEL_SLOPE` (1 m per m) of the written edge, until none is short: a nose row crushed 17 cm into a tyre no longer leaves its unheld neighbours 3 cm away standing 0.7 m lower (`skin-stretch.test.ts`: on the Fleet seed bc52ca no drawn edge stands past 4 times its rest length, the hold stretches none past 3 times what the crush wrote; before, 13.2 and 15).

Before that, `TyreSkin.capAtRest` cuts every carried, sag and levelled lift to the higher of where the point rested and the standing tyres' highest top plus the gap `needOver` holds over a tyre (`BODY_TYRE_GAP` on the body, `TYRE_GAP` on the hood); a point's own tyre lift (`needOver`) stays whole. A sag pass lifts every liftable corner of a sagging triangle by the shortfall over their share, so a crushed bay floor's corner with 4.5 % of the plane threw itself 0.33 m over its tyre and `carryLift` stood the bare bay wall and the fender 19 cm over their rest (the owner's Fleet seed 638849 muscle). `car-tyre-skin.test.ts`: a hatchback at 40 km/h into a standing muscle's right front corner leaves no body point over its rest, the tyres' top or its neighbours' slope (149 mm before). The cap is one height for every point, not each point's own tyre: a cap that rises with rest height keeps the rest order `carryLift` holds. Capped per point at a tyre it rested over, the rows a crush moved over a tyre (a wall hit's nose, a pickup's bay over a wheel pushed 0.4 m inboard) fell back to their rest under the lifted rows below them: the 64 km/h wall's noses folded inward (`car-smooth.test.ts`, the wagon's normal -0.46 against outward) and the pickup's tyre stood 79 mm through its hood (`fleet-tyres.test.ts`); the sag pass's 10 mm over the top left it 1 mm.

**The hold follows the written skin without a step** (`car-tyre-skin.ts` `sagTriangle`, `needOver`; the owner's 2026-10-30 captures: a front piston shot at a tenth of real time and a slow-mo Fleet crash): drawn every frame while the sim barely moved, a crushed front pulsed by 0.1-0.2 m. Two rules switched. The sag pass read each sample of the tyre's top against the topmost triangle over it, so as a crush's folded fascia layers crept a millimetre over one another a 0.13 m lift went on and off every frame (the piston sedan's v1028: 0.674, 0.557, 0.677, 0.579, 0.701 m). And a body vertex crossing 0.9 of the tyre's radius along the road switched from its lift to a push along the road (v1605: a 44 mm push, then a 193 mm lift one step later). Now every triangle over the tyre is read at points fixed on it, `SAG_STEP` apart, wherever it lies: no topmost layer is chosen. It is read only over the tyre's top, fading out at its ends (on the body, where the push fades in: `END_BLEND`) and past the tread's edges. Its lift fades with the liftable share (`SAG_LIFT_FROM` to `SAG_LIFTABLE`) instead of switching at one share; the push fades in across `END_BLEND` instead of at one line; and a wheel well's liner is not read (a lift of its own drew the arch's lip 0.2 m with it, `skin.test.ts` far paint). The drawn skin's worst frame-to-frame up-and-down, the sim barely moving: the piston sedan 116 -> 19 mm; the Fleet capture's cars 212, 12, 153, 182, 135 -> 34, 4, 39, 31, 27 mm.

A third rule switched in the sag pass (`car-tyre-skin.ts` `spreadSagLift`, `kernels/skin/src/tyre.rs` `spread_sag_lift`; the owner's Fleet seed 753fbe at the 1-in-3 skin stride, the coupe's cowl): a lattice point over a tyre whose corner has no room to rise (it stands on the tyre's top) asks the other two corners for its share, and the corner with the most room, picked alone, took all of it, 12 times over where its weight in the point was 0.083. Two corners a millimetre apart in room swapped that pick between frames and one of them jumped 40 mm; a union that moved the crush by a few mm drew the coupe's cowl 60 mm up and back down (bound 30). The shortfall is now shared over the corners with room by their room, so a lift moves continuously with the corners' room, with no jump (`car-tyre-skin.test.ts`, the spill rows; near a heavy corner's target a light corner can still move by up to the weight ratio per millimetre); the coupe's worst up-and-down is 14.8 mm on main, 14.8 and 14.7 mm in the two unions. The fleet's sim digests are unchanged, but a torn arch flare starts from the held body skin (its shell's centre and shape), so a flare torn while a sag spill is active flies differently (REPLAY 222). The Rust twin is rebuilt (`npm run build:kernel`) and the JS/kernel rows hold bit for bit.

**Chase view switches are graded** (`present/drive-cam.ts`, masterclass 23:34, "rather than switching your behavior on or off based on a binary condition, try to fade them in or out over some parameter"): the heading's lean into a slide and the aim's look-ahead along the velocity blend in by `followBlend`, a smoothstep of forward speed from `CHASE.followFrom` (2 m/s) to `followTo` (5 m/s), where one switch stood at 3 m/s (the sim never reads it). A landing's wobble eases in over `CHASE.landing.attack` (0.08 s) and fades out over the hold (`wobbleEnvelope`), so it starts at rest, not at full amplitude. The time scale of the slow-mo and the hit-stop eases too (`CINEMATIC.md`). The sim-side assists (drift entry, the brake-tap pulse and the drift payout) fade as well: "Graded assists" under Arcade handling.

The landing wobble runs at 9 Hz (`CHASE.landing.wobbleHz`, knob 4-15, an older share link's higher value clamps): the talk's 30 Hz (31:23) is the Nyquist rate of a 60 fps display, so pitch and roll flipped sign every frame and aliased at 90 Hz, the strobe the impact shake lost at 100 Hz. `engine-camera.test.ts` samples the pitch every millisecond and fails above 12 zero crossings in the window.

| Class | Ride (Hz) | Damping ζ | Travel (m) |
|---|---|---|---|
| Sedan | 1.3 | 0.30 | 0.13 |
| Muscle | 1.6 | 0.30 | 0.11 |
| Police | 1.5 | 0.35 | 0.13 |
| Truck | 1.1 | 0.25 | 0.22 |
| Monster | 0.8 | 0.35 | 0.45 |

Drawn wheels turn with the signed ground speed over their own radius at their own contact point; a dead drivetrain
freewheels, the handbrake stops the rear pair, and in the air a wheel keeps its last rate under bearing drag
(`wheel-spin.test.ts`). A wreck missing wheels lies on its body corners (`wheel-rest.test.ts`).

## The arcade ↔ realistic slider

`HANDLING.realism`, HUD → Driving → Realism (default 0.25).

| | Arcade (0) | Realistic (1) |
|---|---|---|
| Lateral grip | class grip | × 0.62 (understeers at the limit) |
| Drift assist | holds the body to ≤ 0.62 rad, catches at 4.5/s | off: the slide is yours to hold, catches at 1.1/s |
| Speed through a slide | 80 % of the scrubbed sideways speed returns to the nose | all scrubbed |
| ABS | hides most lock-up | full lock-up |
| Self-righting | after 1.2 s | R only (from 0.6 up) |
| Damage losses | × 0.55 | × 1 |
| Engine-kill travel (sedan) | 0.55 m | 0.15 m (sourced) |

Kill travel per class (`killTravel`) is `0.15 m × durability` at the realistic end and `0.55 m × (1 + (durability − 1) / 2)`
at the arcade end, capped at 0.63 m (`KILL_CEILING`): the engine block reaches about 0.64 m by accumulated wrecking, so even
a monster truck can still be killed. At the realistic end a sedan dies on the first wall hit over about 50 km/h.

A derby car's kill limits (`armKill(deform, cls, realism, "derby")`) are `DERBY_KILL_SCALE` (0.7935) of that travel plus a
wear limit, `DERBY_WRECK_ENERGY` (250 m²/s²: every hit's EBS² capped at 36, summed over all ends) over `DERBY_WEAR_GAIN` (1.35: a derby hit wears
a car 1.35 times what the race formula says, `vehicle-classes.ts`); the travel share and the wear share add. Race and fleet keep the travel alone and no wear limit.

## Damage → drivability

From `deform.drivetrainHealth` (1 − block travel / kill travel), `deform.wheelsOn` and whether the car has crashed:

| Stage | When | Effect (realistic end; arcade × 0.55) |
|---|---|---|
| Healthy | never hit | none |
| Dented | crashed, health > 0.6, all wheels | cosmetic only |
| Damaged | health 0.25–0.6, or one wheel off | up to −12 % top speed, power −16 %, pulls toward the struck side |
| Limping | health < 0.25, or two wheels off | up to −26 % top speed, stronger pull, smoke |
| Dead | block travel past the kill travel, all four wheels off, or derby elimination | no drive |

A car short of dead never drops below 60 % of its class top speed (`LIMP_FLOOR`).

**Wheels off** (`vehicle/wheel-loss.ts`, one rule for the player and every AI through `applyDrive`). Thrust and traction come
from the wheels on (a quarter each); the class's driveline (`ClassStats.drive`) decides which axles' grip the traction reads,
`wheelLoss` only how many wheels are left to read it with. Steering is the front wheels' share (both gone: none, one gone: half the lock), thrust is wheels on / 4 and top
speed its square root, brakes are the wheels on with the fronts taking 60 %, an axle with both wheels off keeps 35 % of its
sideways grip, every lost wheel scrapes the body for 0.5 m/s², and the handbrake needs a rear wheel to lock.

A dented car under power drives on its tyres: the sliding-wreck ground drag (`groundMasses`, `bleedAfterSlide`) only slows
a coasting or dead wreck.

**Tyres that do not turn.** A dead wreck's wheels are dragged, not rolled, and a parked car's (`parked`: the car in the Doors, Piston, Press, Stack and Lab scenes, and at a mini game's start) are held: each tyre rubs in every direction at a friction times the grip of the surface under it (`car-air.ts`, `GRIP`), `CRASH.muSlide` (0.75) for the wreck's, `MU_TYRE` (0.9) for the undamaged parked car's. So a wreck slides twice as far on grass as on asphalt and keeps its spin as much longer, and a parked sedan stands on up to 35° of asphalt, 29° of dirt, 22° of grass and 20° of sand or mud, then slides. The metal of a body rubs at `MU_BODY` on every surface. The tyres of a car that is driven, or stands on its brakes, take the surface's grip in `applyDrive`, not here.

**No fuel cut.** A side hit leaves the drive whole: the side-hit fuel cut-off (gas and boost zero for 3 s past a 10 g side hit) was removed at the owner's call, since a sideswipe on a race wall lost the gas for the whole 3 s.

**Tyres in a hit's contact window.** A crashed car in contact slides on its tyres: the sideways speed `applyDrive` takes off per second is the sliding friction of a locked tyre, `CRASH.muSlide · FRICTION_G` times the axles' mean grip, for every car. The arcade grip (`grip`) is several times that and cancelled a side hit's exchange as the contact made it: a struck car at rest lost nearly all of the t-bone's sideways speed and never took the pair's common speed. After the last contact the arcade grip comes back over the contact window (`CONTACT_WINDOW` in `deform/constants.ts`, `DeformSolve.settledShare`), blended by the time since the contact, never switched in one slice (masterclass 23:34, "fade them in or out over some parameter, even if that parameter is time"; a switch at the window's close climbed the whole of it in one slice). `vehicle/crash-window-grip.test.ts`.
