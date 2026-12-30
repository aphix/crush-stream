# Door and mirror knock rig, body lamps

Scenes from the owner's sketch (`docs/door-mirror-sketch.png`), seen from above with the car's
front at the top:

- **A**: the door is shut. A ram runs rear→front along the side with a small gap to the body. It
  catches only the mirror and knocks it off; the car takes no other damage.
- **B**: the door is open. The ram runs rear→front into it and drives it past its stop. Below the
  hinge limit the door is pushed to the stop and stays there; above it the door leaves with its
  mirror. The car takes no other damage.
- **C**: the door is open. The ram runs front→rear and swings it shut. A light push re-closes it and
  latches it; a hard push slams it off.
- **D** (key 6): a quarter panel stands out (hinge 0.45, 0.18 m off the body). The ram runs
  rear→front and pushes it back: a light push leaves it dented but on, a hard one tears it off.
- **E** (key 7): the same panel; the ram runs front→rear into its free end and pulls it out: a
  light pull opens it, a hard one tears it off. The panel is the door's mirror image (hinged at its
  tail), so the directions swap. Open doors also swing with the car's own acceleration; see
  [`PANEL_FLAP.md`](PANEL_FLAP.md).
- **F** (key 8): the trunk lid is shut; a ram square into the tail crushes it and springs the lid past its latch.
- **G** (key 9): the lid is on its stop; a hard enough hit tears it off. See Lids, below.

Code: `vehicle/car-core.ts` (hinge constants) and `vehicle/car-parts.ts` (hinge state and rules:
`swingHinges`, `syncAttachedParts`, `evaluateBreakage`, `loadDoorStop`), `scenes/door-rig.ts`
(`DoorRig`, DOM-free), `contact/door-contact.ts` (door and mirror colliders `hitDoor`/`hitMirror`),
`present/engine-doors.ts` (ram visuals), the doors scene in `engine/engine-rigs.ts` (`fireDoorRam`,
`stepDoors`), and `DoorPanel` in `components/hud-panels.tsx`. Tests: `door-rig.test.ts`, with the
headless `fireRam` in `door-rig.test-util.ts`.

## Hinge model (`car-parts.ts`)

Each door has a `DoorHinge`: open angle θ, rate ω, `latched`, the energy `load` its hinges have
taken at the stop, and its mirror's fold. The door is a thin slab about its front edge:
I = m·L²/3, with m = 25 kg and L the car's own door length (`style.door.length`): the sedan's
L = 0.98 m, so I = 8.00 kg·m².

`swingHinges(dt)` runs the free swing of every unlatched door, hood and lid:

- Hinge friction: ω decays at 0.8 /s.
- **Check-strap stop** at θ = 68°. The door's swing energy ½Iω² at the stop goes into `load`. The
  strap's detent then holds it (ω = 0). Once `load` reaches `HINGE_TEAR_J` the door tears off
  with its trailing edge's velocity.
- **Latch** at θ = 0, or at a crash jam that leaves the free edge within `LATCH_REACH_M` (5 cm): a door or lid closing at `LATCH_CATCH_RATE` (0.2 rad/s)
  or faster latches (ω = 0). One creeping home slower than that rests unlatched against its seal (a real latch needs a push to engage: a sprung drop gate,
  which has no struts, settled to 0.0001 rad/s and latched again). A deeper jam stops it there, unlatched.
  If one slam carries ½Iω² ≥ `SLAM_TEAR_J`, the door is wrenched off instead and leaves outward and rearward.

The ram calls `loadDoorStop` when it pushes a door that already sits on its stop. The car is rigid
there, so the strap takes the ram's closing energy ½·m_ram·v².

### Crash-driven doors and mirrors (C1/C3) are unchanged

The crash rules for doors and mirrors still run in `syncAttachedParts` and `evaluateBreakage`:

- **C1**: a door is loaded only by a hit on its own side. End-on crush jams it at most
  `DOOR_AJAR` open. A side hit tears it off only at EBS ≥ 12.5 m/s.
- **C3**: a mirror folds with the door skin under it.

The pose is shared (`posePart`). A door shows `max(hingeT·1.45, θ)`, so the crash value jams the
door open on top of the free swing. A mirror adds its fold on top of the crash fold. A wall crash
never touches the hinge state. The test `door-rig.test.ts` "given a car driven at 64 km/h head-on into a wall, when the crash settles, then both doors stay on and both hinges are shut, latched and unloaded" checks this, and the existing `crash-parts` door tests are unchanged and pass.

### Mirror

The mirror folds about its base. In lane A the ram face pins the trailing face of the mirror cap,
so the fold follows the ram (`mirrorSweep`). The fold stops where the cap's tip clears the face
(acos(gap/reach)); short of the 75° stop the ram passes there. At the fold stop (75°) the cap
still sits in the lane, so the stop must take the ram:

- If ½·m_ram·v² < `MIRROR_BREAK_J`, the ram stops and the mirror stays on, folded.
- Otherwise the mirror snaps off with the ram's speed, and the ram goes on minus that energy.

So a light push folds the mirror and a real hit breaks it off.

### Thresholds

| constant | value | source |
|---|---|---|
| hinge strength | 11 kN longitudinal, 8.9 kN transverse | **sourced**: FMVSS 206 (`.extraResearch/perplexity/12-detach-part-thresholds.md` §3) |
| `DOOR_MASS` | 25 kg | guessed (front doors are 20–30 kg) |
| `DOOR_OPEN_MAX` | 68° | guessed (check straps stop at 65–70°) |
| `HINGE_TEAR_J` | 220 J | 11 kN at the pins is ~1.8 kN at the door through a ~6:1 strap lever, over ~0.12 m of plastic travel. The load is sourced; the lever and travel are **guessed** |
| `SLAM_TEAR_J` | 360 J | 8.9 kN transverse over ~4 cm of striker and hinge crush. The load is sourced; the travel is **guessed**. A hard hand slam is ~17 J |
| `MIRROR_FOLD_MAX` | 75° | guessed |
| `MIRROR_BREAK_J` | 30 J | **guessed**: the research file has no mirror source (§2). ECE R46 is the place to check |
| hinge friction | 0.8 /s | guessed |

## Lids (`hinge-spec.ts`, `car-parts.ts`)

The trunk lid, hatch, SUV liftgate and pickup/monster drop gate (part slot 3, `LID.trunk`, hinge `tail`) swing on the same
`DoorHinge` as the doors. Its `spec` (`HingeSpec`, static, never netted) comes from the style's `boot` (`lidSpec`):

- **Hinge line:** `boot.pivot` (car `[y, z]`; default the panel's `origin`). The trunk mesh is built local to it, so the lid
  turns about car x through it. The free edge is the panel edge farthest from the pivot; a chord rising more than 45° from the
  pivot is a drop gate (`dir` −1, opens rearward-down), anything else opens up (`dir` +1). A pivot more than 0.2 m above the
  panel's top edge (`origin`) is a roof hinge (`roofHinged`): a hatch or liftgate.
- **Shape (`makeTrunkGeometry`):** a deck lid lofts on the deck line from `z0` to `z1`; its optional `drop` `{ y, w, z? }` folds it
  over the tail edge (8 cm radius) and down the rear face to `y`, narrowing to the half-width `w`; the face's top stands at `z1`
  and its bottom edge at `z` (default `z1`, upright; another `z` leans it like a tailgate's `z0`). A tailgate is an upright (or
  leaning) panel. The owner's reference
  (`.tmp/ModernCarDesign/owner-trunks-popped.png`): the sedan and police lid is hinged at the rear window's base and wraps the
  tail down to the plate recess, the tail lamps' inner halves inside its face (`drop`); the muscle's is a flat deck to the tail;
  the hatch and SUV gate is roof-hinged, carries the rear window and wraps down to just above the bumper (`drop`); the pickup and
  monster drop gate falls level. Only the hatch and SUV gates have glass.
- **Swing data:** `boot.swing` (`LidSwing`), or the preset for its kind: `TRUNK_LID` (deck lid, 12.4 kg), `HATCH_LID` (18 kg,
  any other gate opening up, a roof-hinged deck lid included), `LIFTGATE` (26 kg, the SUV sets it), `DROP_GATE` (22 kg). `rise`
  is the chord's angle above level on the stop; a drop gate's 0 stops it level (90°) on its cables. A new car only adds data.
- **Drive law (`lidAccel`):** a uniform slab about one edge, I = m·L²/3, pushed by its weight under gravity plus the car's vertical
  acceleration (a landing on the wheels weighs it down), its struts or torsion bars (`lift`: 0 none, 1 balanced, 1.5 lifts it to the
  stop), the car's fore-aft acceleration and the wind (`windPush`, docs/PANEL_FLAP.md). A hard launch swings an open deck lid down off
  its stop; coasting lets it rise back; a sedan dropped 2.5 m onto its wheels (a hatch 2 m) slams its open lid shut and latches it.
- **Pop:** rear crush drives the lid's crash hinge value, `hingeT = (c − 0.1) / 0.3` of the rear bumper cage's compression c
  (sensor 18 alone stays under 0.08 even at 55 km/h). Past `ajar` 0.2 the latch springs at the jam angle `min(hingeT·0.5, stop)`.
  Only fresh crush springs it: a lid latched again over an old dent stays latched.
- **Re-latch:** shut (`shutLid`, or its own swing) under `slamJ` it latches, onto a crash jam too if the jam leaves its free edge within
  `LATCH_REACH_M` (5 cm); a harder slam wrenches it off. A hand's 50 N held on the free edge closes and latches a sedan's lid sprung by F;
  a fingertip's 10 N does not beat its torsion bars.
- **Shut by what it meets (`shutLidOn`, `door-contact.ts`):** a wall, a solid prop, the ram or another car the open lid runs into shuts it just far
  enough to clear, as a wall shuts an open door, on every path a door is met on (`partContact`). It closes no faster than the two do, so it latches or
  is wrenched off by the same `slamJ`. It is never shut past its crash jam (the crushed tail holds the lid and the wall alike); where that jam stands in
  the wall itself, a deck lid, which reaches less far back on its stop, is left to come up. A gate open on its stop is wrenched off by a wall the car
  backs into at about 10 m/s or more. One that is on its way up does not latch: it is held down with its pop spring wound and comes up once there is
  room, also after both cars have fallen asleep. Another car meets it with its own body at its own height (`underTop`): a drop gate comes to lie on the
  hood behind it. A moving striker on a lid that hangs on its stop loads the strap instead (`hitLid`).
- **Hood:** the same `DoorHinge` and law (`hoodSpec`, from the hood mesh's own rear and front edges): 16 kg on struts at `lift` 1.2,
  turning nose-up about its rear edge's top to `HOOD_OPEN` (32°, the owner's open-hood photos; the show pose's open hood is this swing).
  Its crash hinge value runs on the bonnet's crush as before; past its `ajar` 0.05 (its latch is at the nose) a front hit springs it:
  the sedan's at 44 km/h into the wall, not 42. A sprung hood only slightly unlatches: the pop lifts its nose onto the **safety catch**
  (`HingeSpec.catch`, `HOOD_CATCH_M` 4 cm above its crash pose), where its pop spring and struts (no dead band: `taper` 0) hold it, as
  real hoods do (FMVSS 113's second latch position; in 56-64 km/h frontals a hood stays latched or on its catch and buckles). Opened by
  hand above the catch it swings to its stop. Same re-latch (a hand's 50 N latches the 44 km/h one), stop tear and slam rules as the boot;
  its crash tear (crush past `hingeT` 0.78) is unchanged. A two-sedan head-on springs it from 48 km/h each (46 leaves it latched).
- **Crash fold (`lid-fold.ts`, `HingeSpec.fold`; the hood):** a crush does not turn the whole hood about its cowl. Its hinge value `hingeT` is the crush
  past `HOOD_CRUSH_ON` (0.10 m) over `HOOD_CRUSH_RANGE` (0.6 m), so `HOOD_CRUSH_RANGE · hingeT` is the length the crash took off its chord; sheet steel
  keeps its length, so `share` (0.25) of that buckles the hood out of its plane: a V on its crease line (`crease` 0.5, the middle) of height
  `½·√(L² − (L − share·range·hingeT)²)` over the lattice skin (`ridgeHeight`, L the chord from its hinge edge to its free edge), straight lines to its two edges.
  `DeformableCar.skinHood` writes it on the bonnet's skin after `skinPanel` and the ride of its rim on the body's skin (`rideRim`, CAR_MODELS.md), and the cage's hood panel (`CageLive.panelRidge`, `skinCage`) stands the same
  height on the same lattice, so the surface other cars stand on is the buckled hood. No whole-lid turn or lift: the hood's crash pose is its fold, and
  the swing past its jam (the catch, a hand's opening) turns it about the cowl. The boot lid keeps its rigid jam (it has no `fold`). A 56 km/h wall folds the
  hood 13 cm over the line between its ends (its rear third turning up 16°, its front third down 25° from rest), 20 km/h none (under its yield).
  Rows: `hood-fold.test.ts`.
- **Tear:** stop energy past `tearJ`; crush past `hingeT` 0.78; or an open lid hit past `tearT` 0.5 at EBS ≥ 12.5 m/s. A torn lid
  flies as a loose part at its own mass and tumbles the way it opens. A door or lid already resting on its stop takes no strap
  load from the push holding it there (else a drop gate on its cables would tear off on its own).
- **Rear glass:** a roof-hinged hatch or liftgate carries its rear pane: the pane is the trunk mesh's child at −pivot, so it
  swings, tears off and resets with the gate. The contact cage keeps the pane at rest while it is on (it does not swing).
- **Cage:** a wrapping lid's boot cage reaches 2 cm below and behind its face, so the face skins without clamping.
- `hingesLatched` counts the hood and lid with the doors. API: `setLidOpen`, `lidAngle`, `shutLid`, `lidHinge`, `lidOff`, `ripLid`, `hoodHinge`, `hoodOff`.
- **Gas struts** (hatch, liftgate; `taper` `STRUT_TAPER` 0.3 rad): a strut's line runs close to the hinge near shut, so its lift fades
  to none over the last ~17°, where the gate's weight wins; a deck lid's torsion bars (`taper` 0) lift all the way. A latch that lets go sets
  no angle: its pop spring throws the free edge up at `LATCH_POP_MPS` (2 m/s, the lightest 0.5 m/s step that carries a hatchback's gate past
  that dead band) and the swing integrates from where the lid is (`popLatch`, from `springSwing` and `springLidLatch`); its struts then
  raise it to its stop over real frames (a 30 km/h rear hit's hatch edge peaks at 2.8 m/s). A gate on its stop
  takes a liftgate's closing push to start down (1.5× what its struts hold there: 79 N for the hatchback, 112 N for the wagon); the
  sedan lid's 50 N leaves a hatch up. Pushed into the dead band, it falls shut and latches.
- **Cage:** the collision cage takes a hood's and lid's crash pose only (`hingePose(..., false)`): a swing lives with the detachable
  parts, as a door's does, so host and client fit the same cage whatever the swing.

Rows: `hinge-spec.test.ts`, `wall-lid.test.ts` (a wall, a lamp post and another car shut an open lid), `lid-swing.test.ts` (pop at 30 km/h but not 14 km/h on the rear wall, drop gate at exactly 90°, gates
on their stop, surge, re-latch and slam, stop tear, a hit on an open lid, the rear pane, the wind at highway and walking speed, the
landing, a hand closing a sprung lid and hood, the G tear of a sprung lid and the stop tear of a sprung hood), `engine-replay-lid.test.ts` (a sprung
and a torn lid replay bit-exact on a peer's cars), and the Doors-scene F/G rows in `door-rig.test.ts`.

## Rig (`door-rig.ts`)

The car is parked at the origin facing +Z. The ram is a box: a face width × height × 0.5 m. It is
kinematic except for the momentum it trades with the door and the mirror. It is a striker box in
the shared contact (`external-contact.ts`, [`CONTACT_PARITY.md`](CONTACT_PARITY.md)): the door and mirror colliders
below are `partContact`, the same code a car running down the side meets, and `bodyContact` dents
the skin if a lane reaches it (the stock lanes stay clear of it, so body Δ stays 0 mm). Contact
runs in 0.5 ms substeps.

The door is a slab in top view from its hinge to its trailing edge. A free door takes one
restitution impulse (e = 0.2) through its effective mass I/k², where k = r·sin θ is its lever
across the travel. Then the slab is pushed out of the face.

Heights are as the world draws them: the style's own heights over its class's lift (the monster's body rides 0.87 m up). `laneFor`
adds the lift, `partContact` takes it off the striker's heights before it asks the door, mirror and panel colliders (`bodyEdge` does its
own), so a head meets a lifted car's door where the door is drawn.

| lane | travel | inner edge \|x\| | width | height (m, over the lift) | door at start |
|---|---|---|---|---|---|
| A `mirror` | rear→front | mirror base + min(0.03, 0.75 × reach × cos 75°) (`laneFor`; sedan 0.772, muscle 0.722) | 0.4 | from 2 cm under the drawn mirror's top, 0.6 tall (sedan 0.98–1.58) | shut, latched |
| B `overOpen` | rear→front | 0.95 | 0.6 | 0.30–0.75 (below the mirror) | 55° |
| C `shut` | front→rear | 1.10 (outside the open door's mirror) | 0.6 | 0.30–0.75 | 55° |
| D/E `panelPush`, `panelPull` | rear→front, front→rear | body edge at the head's heights + 0.03 (`laneFor`; sedan 0.846) | 0.6 | 0.30–0.75 | panel at hinge 0.45 |
| F `lidPop` | rear→front, into the tail | centred (x −0.6…0.6) | 1.2 | 0.30–0.90 | lid shut, latched |
| G `lidTear` | rear→front, over the deck | centred | 1.2 | the open lid's lowest point (3 cm under it) up 0.4 m; a lid that opens up stands over the deck, which the head clears by 2 cm (`hangingLidHeights`; sedan 1.03–1.43, pickup's gate 0.57–0.97) | lid on its stop |

A mirror's lane stands no further out than the cap can fold under: a short mirror (the muscle's 0.105 m bullet, the hatchback's, the SUV's,
the monster's) clears a face 3 cm out at under 75°, before its stop, and the ram slid past it; the gap is at most 0.75 of the cap's sideways
reach at the stop, so the cap is still in the lane when the stop takes the ram.

A quarter panel's hit (`hitPanel`) follows the drawn sheet's chord from its hinge to its free end, not the hinge's line along the car: the body
widens ahead of the tail, so the free end rests outboard of the hinge (`PanelRegion.lean`: the SUV's 0.145 m) and a ram on the body's side
passed a stretched SUV panel that is drawn 0.14 m into its lane.

F's head runs at the shut lid's heights (a flat deck lid sits above the stock head: the coupe's top is raised to it) and hits the tail the lid is
latched to. A latch holds 9-11 kN fully latched (about 100 J through 10 mm; `.extraResearch/perplexity/2026-10-26-trunk-latch-strength.md`), so a
blow opens a lid by the tail's intrusion shifting the striker off the latch, not by its own energy: `hitLid` marks the car when a face at the lid's
heights has passed the tail, and the step's end (`stepBreakage`, never mid-slice: the arming slice throws the tail's masses 3-4 cm past where they
settle) springs the latch if the rear bumper masses stand `LID_LATCH_CRUSH_M` (2 cm, guessed) forward of their rest; the lid swings open on its struts.
A tap that dents the tail by millimetres leaves it latched. Measured over derby heats and a race field, 1.2 cm made lids re-spring on wrecks lying
together (30 springs in one heat) and 2 cm adds a handful of pops to the crush rule's (31 against 29 over four 8-car derbies, 5 against 1 in two
7-rival races at the ramming slider). F's hard shot is 12 km/h with 100 kg (a 2.2 cm crush, 333 N·s: a parked car moves under 10 cm), its gentle
one 6 km/h with 20 kg (1.5 cm: the latch stays); a drop gate has no struts (its `lift` is 0), so a sprung gate is off its latch and stands a few
hundredths of a radian open. These replace the headless-pickup pins (15 km/h latched, 30 km/h sprung with 1500 kg): there only the whole tail's
crush, 30-50 kJ that carried the car 3-6 m, could spring a lid. The head stops short of the drawn rear seat's back (`CarParts.rearSeatBackZ`) in
every shot of the rows.

G's head runs over the deck, level with the open lid, and meets the lid (`hitLid`): the lid hangs on its stop and the strap takes the head's
closing energy, as a door pushed past its stop does. Under the hinge's `tearJ` (trunk lid 150 J, hatch 200 J, liftgate 300 J, drop gate 450 J) the
lid holds and the head stops on it; past it the lid leaves and the head goes on with the rest. While the lid hangs the body contact waits (its plan
outline has no heights to tell the tail from the lid over it). G's hard shot is 12 km/h with 100 kg (555 J: every style's lid goes, the car
moves under 10 cm).

### What the lanes meet, per style

Every style's drawn parts, and the lane that meets each (`door-rig.test.ts` fires every lane at every style and checks the head's lane overlaps
the drawn part by at least 1 cm, the part comes off a hard shot, and nothing comes off that the head never met):

| drawn part | lane | how it breaks | styles |
|---|---|---|---|
| mirror on a shut door | A | its cap folds about the base to 75° and snaps off past `MIRROR_BREAK_J` (`hitMirror`) | all seven |
| mirror on an open door | B, C | rides its door | all seven |
| front doors | B, C | pushed past the stop or slammed (`hitDoor`) | all seven |
| quarter panels | D, E | bent back or pulled out, torn past `PANEL_*_J` (`hitPanel`) | all seven |
| rear bumper, tail lamps, the shut trunk lid | F | the tail's crush (`strikeCar`); a crush past the latch's `ajar` springs the lid | all seven |
| open trunk lid (deck lid, hatch, liftgate, drop gate) | G | on its stop the strap or cables take the head's closing energy and past the hinge's `tearJ` the lid leaves (`hitLid`) | all seven |

No lane runs at the front bumper, hood, head lamps and grille, the wheel-arch flares, the police light bar, the wipers or the glass (a hard
F shatters the panes by the tail's crush, not by a hit on them). Door handles and the chrome trims are skin of the door and the body, not
parts of their own: they go with the door or follow the dent. The shut door itself is not met (the lanes stay clear of the body); a mirror on
an open door rides by the A-pillar, behind the slab, and is not a collider.

`fireRam(car, scenario, { kph, kg, side })` runs one shot at 60 Hz the way the engine does
(`integrate`, `step`, `stepBreakage`, `updateSkin`). It returns:

- what is off the car (a mirror riding its torn door counts),
- the door angle, latch state and hinge load,
- whether the ram was stopped,
- the largest control-particle and skinned-vertex move since the shot began. The door and mirror
  are separate meshes, so neither is in these numbers.

### Measured (right side; the left side is the same, see the tests)

| scene | ram | off | door | other | body particles / vertices |
|---|---|---|---|---|---|
| A | 4 km/h, 38.9 kg (0.8× break energy) | — | 0°, latched | mirror folded 75°, ram stopped | 0 / 0 mm |
| A | 4 km/h, 60.8 kg (1.25×) | mirror | 0°, latched | | 0 / 0 mm |
| A | 50 km/h, 1500 kg | mirror | 0°, latched | | 0 / 0 mm |
| B | 5 km/h, 120 kg | — | 68° on the stop | hinge load 104 J, ram stopped | 0 / 0 mm |
| B | 15 km/h, 300 kg | door, mirror | — | hinge load 2.5 kJ | 0 / 0 mm |
| C | 4 km/h, 300 kg | — | 0°, latched | | 0 / 0 mm |
| C | 40 km/h, 300 kg | door, mirror | — | slammed off | 0 / 0 mm |

Thresholds from a 1 km/h sweep:

- B tears the door off from 5 km/h with 300 kg and from 8 km/h with 120 kg.
- C slams it off from 15 km/h with 300 kg and from 24 km/h with 50 kg. Only the door's speed
  counts, so the ram's mass hardly matters.
- A snaps a mirror from 6 km/h with 30 kg.

## Scene

To open the scene, pick **Doors** in the scene picker or press **N**. The panel has:

- **A** / **B** / **C** / **D** / **E** / **F** / **G** buttons (keys 1–3, 6, 7, 8, 9). Every click re-parks the car and the rig
  (`fireDoorRam` runs the scene's reset first, the camera kept), then sets the door shut or open for that scene (D and E: the door
  shut, the panel at hinge 0.45; F and G: the lid shut or on its stop). A second click never starts from the first shot's state: a
  sprung lid, a crushed tail, a torn part or a pushed car.
- **Left/Right door** (key 5) and **Door open/shut** (key 4).
- Speed and mass sliders.
- The last shot's outcome, including the body Δ.
- The share link's `dlid` parks the car with its lid shut (0, default), on its stop (1) or torn off (2): `DoorRig.attach` sets it
  after every reset (`resetVisual` re-hangs the lid before the park), and a new value re-parks the car.

The ram (head, post and floor rail) is one instanced draw.

## Lamps on the body, each a light (`lamp-lights.ts`)

Each lamp unit (housing and lens, one draw) is seated on the body skin, never on the bumper; the
grille and number plate stay on the bumper. Its seat is held to the skin all over its lens
(`lamp-hold.ts`) and its unit bends with that skin (`lamp-bend.ts`). Both are done again only
when the skin is written, including the deferred LoD flush. So a
detached bumper leaves the lamps behind and a crushed corner carries its lamp. Each lamp breaks
only from its own corner's sensors (heads [1,4] / [2,5], tails [16,10] / [17,11]); see
`lamps.test.ts`.

Each body sets its own seats (`BodyStyle.lamps`, car-variants.ts): the head lamps on the nose between
the grille and the header panel (the shared front clip, so the same on every body), the tail lamps on
the tail panel, standing upright in its corners beside a tailgate (hatchback, wagon, pickup: the
tailgate stops `TAILGATE_INSET` inside the corners). Every housing sits whole on its body's skin,
not on a bumper, grille or boot. The pool's light and glow come from the seat's world matrix, so a
class lift (truck +8 cm, monster +48 cm) raises them with the drawn lamp.

Real lights come from a fixed pool created once in the `CrashEngine` constructor:
`SPOT_POOL` = 4 white SpotLights for headlamps and 4 red tail SpotLights (`LampPool.tails`) whose 90° cone lights only the
half-space behind the lens (a point light there reached forward into the cabin and bed as a red glow; a siren's hangs over its
lens pointing down), with no shadows; a phone gets 2 + 2 (`PHONE_POOL`, `lampPoolFor`; `?lamps=full` gives it the
full pool for an A/B). Lights are never added, removed or visibility-toggled at runtime. Doing that
changes three's lights hash and recompiles every lit material (see 32c53c1). Off, broken and
unassigned lights sit at intensity 0, like `impactLight` and `winnerLight`.

Every head and tail lamp has a weight `w` in [0, 1], its realness: its real light shows at `w` of
full intensity and its fake pool at `1 - w` of full colour, so the sum looks constant as a lamp slides
between the two (no snap from a painted pool to a real light and back). `LampLights.update` (given the
frame's wall `dt`) sets each lamp's target weight:

1. a lamp of the followed car (the driven or watched one) or of the highlight clip being played
   (`ReelDirector.cars()`): 1, ranked first (followed, then highlight),
2. any other lamp, on desktop only (`LampLights.middleTile`): 1 within 0.25 NDC of the centre of the
   view and 14 m of the camera, easing smoothly to 0 by 0.7 NDC and 40 m, and 0 behind the camera.
   This is the lamp's own position, not its car's, so each head and tail fades by its own screen
   position (`REAL_R0/R1`, `REAL_D0/D1`).

The weight slews to its target over 0.3 s (`FADE_S`; a frame's step is capped, `FADE_DT_MAX`). The fixed
pool is shared by the best-ranked lamps and handed over without ever swapping a lit light: a lamp is
admitted into a *free* light (at weight 0, if its target is at least `ADMIT`), keeps it while it is
among the best `SPOT_POOL` heads or `LampPool.tails` tails (a lamp already holding one ranks `HYSTERESIS`
higher, so none chatters at the cut), and gives it up only once its weight is back at 0 (so a slot may
sit unused for a few frames while one lamp fades out and the next waits to fade in). The very first
frame snaps instead of fading in. Lit lights are packed best-first, so a spare one is at intensity 0.
A lit police siren takes a point at once (a lamp's weight is not needed, it already flashes),
outranking every tail but the followed car's and cutting the weakest tail lamp if it must.

The fake pool is one `THREE.InstancedMesh` (`pools`, a ground decal at `GROUND_LEVEL.decal`,
additive, no depth write, one draw for all lamps, no per-frame allocation; an instance's colour is
its pool colour times `1 - w`, left out at `w` = 1). Each instance is a flat quad whose near edge is at
the lamp's foot (the ground height under it, `activeGround().heightAt`), running along the lamp's axis.
A headlamp's reaches 0.75 times as far as its spot's aim (`AIM` ahead, dipped `DIP`) meets the ground,
to at most 10 m and at the height of the ground under its own far end; a tail lamp's is a 1.6 m red square straight back. Its sprite is shaped like the spot's
pool on the road (dark at the lamp, brightest a fifth along, then a fading fan) and `POOL_HEAD` /
`POOL_TAIL` were set so its summed ground luminance matched a short spot's (40 falling off with the square,
22 m); the spot since reaches 60 m on a course and 22 m in the city (`HEAD`, `LampLights.reach`: no lamp
casts a shadow, so a long beam would light the streets behind the houses), so it lights more road than
its decal shows. Fake pools need no lights, so they work on every FX tier and on a phone. Lamp posts have
always used the same kind of decal (`makeLamp`'s `LAMP_POOL`, night only), not a real light. Every
intact lamp also gets an additive glow sprite in a single `THREE.Points` draw, and the lens emissive
tracks its on/broken state.

Render ms (Edge D3D11, RTX 4080 Laptop, 5 s per cell after 3 s warm-up, before → after):

| cars | fleet | derby |
|---|---|---|
| 10 | 2.14 → 1.68 | 2.78 → 2.85 |
| 24 | 5.70 → 5.71 | 6.91 → 6.86 |
| 32 | 7.86 → 8.32 | 8.56 → 8.85 |

With the 8 pool lights removed in-page, the lights alone cost −0.17 to +0.41 ms of render. That is
within run-to-run noise: two "before" runs differ by up to 0.94 ms at derby 24. Draw calls are
unchanged apart from the one glow draw. If the cost ever grows, shrink the pool constants first.
