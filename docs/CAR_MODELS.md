# Car models

Every drawn car is one `BodyStyle`: a spec table the shared builders turn into the body, its parts, the collision cage and the
soft-body rig. A style is data only; nothing in a builder names a style.

## Files

| Path | Holds |
|---|---|
| `src/game/vehicle/car-variants.ts` | The `BodyStyle` type, `CarStyleId`, `CAR_STYLE_IDS` (netplay wire order: append only), `FLEET_STYLE_IDS` (spawn order) and the `CAR_STYLES` registry |
| `src/game/vehicle/car-styles/<id>.ts` | One car's table |
| `src/game/vehicle/car-styles/platform.ts` | Pieces several tables share (the station helper, front clip, lamp seat, cabin tub, the platform tyre). A table that diverges writes its own value instead of importing the shared one |

The tables are one data table split a car per file ([`ARCHITECTURE`](ARCHITECTURE.md) W5): `check:boundaries` C13 lets two
tables carry the same number, but a number also typed outside `car-styles/` must be one imported constant.

## The spec

`dims` (metres, car space: origin on the ground midway between the axles, +z forward) is what the car's reference was
measured to, and the built car is held to it within 5 mm (`car-variants.test.ts`):

| Field | Meaning |
|---|---|
| `wheelbase` | Axle to axle |
| `overhang.front`, `overhang.rear` | Axle to bumper face; length = front + wheelbase + rear |
| `track` | Wheel centre to wheel centre |
| `width` | Widest drawn body, mirrors off |
| `height` | Ground to roof crown at rest, light bar off |
| `rideHeight` | Ground to floor pan, class lift off |
| `wheel.radius`, `wheel.width` | The tyre, before the class's `wheelScale` |

Mass, centre of gravity, lift and `wheelScale` stay per class in `vehicle-classes.ts` ([`HANDLING`](HANDLING.md)).

The shape tables describe the surfaces inside those bounds: `profile` (side-profile stations rear to front: shoulder
half-width, beltline, roof height and width, how much greenhouse), `roofZ`, `windshieldTop`, `rearGlass`, `quarter`,
`midPillarZ`, `rearBulkhead`, `tubs` (open floors), `rearDoorSeam`, `boot` (deck lid, or a hatch / tailgate; a tailgate's
optional `z0` leans its panel from its bottom edge `[y0, z0]` up to its hinge; a deck lid's optional `drop` `{ y, w, z? }` wraps it
over the tail edge (8 cm fold) and down the rear face to `y`, `w` its half-width there, the face's top at `z1` and its bottom at `z` (default `z1`); optional
`pivot` `[y, z]` is the hinge line the lid turns about, default its `origin`, and decides the swing: a chord rising over 45° from
it is a drop gate, a pivot over 0.2 m above the panel's top edge is a roof-hinged hatch or liftgate that carries the rear glass
(and, drawn only, a painted rail up each side of it from the panel to the spoiler: behind the glass's frit band, and out under a
`postShare` post, so a gone glass leaves its window framed at the edge);
optional `swing` is its `LidSwing` (mass, struts, stop rise, latch and tear bars), default the preset for its kind;
[`DOOR_RIG.md`](DOOR_RIG.md), Lids), `lamps`, and the
optional `livery` and `lightBar`. `rig` overrides the soft-body cages a body's panels need.
Drawn only: `rearGlass.frame` `[side, bottom, top]` (m) draws the clear pane that far inside the outline and the band out to it as
the glass's black frit, so it swings, breaks and tears with the pane; `rearGlass.round` (m, an unframed glass) rounds the clear pane's corners to that radius, the black frit filling the square outline and a `windowTrim` bead following the arcs, and `rearGlass.roundOutline` rounds the glass's own outline too (its frit corners stand 1 cm in behind it, a dark backing seen only through the gaps round the arcs, so the body shows up to the bead; the pane's vertices are its cage-skinned rest, so it moves the cage source); `grille.lean` (rad) leans the grille's top back about its centre line onto a raked face; On the drawn pane the frit band's rows run through the clear pane's own columns and rows (welded, no T-junction crack at the seam); the cage's pane keeps four chords along each band edge.
`grille.rim` draws the surround in its own finish (a chrome frame round a black mesh; absent, `finish`); a mesh or hex grille's `count` sets its lines each way (absent, the default pitch);
`lamps.brake.inset` (m) seats the high-mount stop lamp that far into the glass or skin its probe meets, so it stands nearly flush instead of 1.6 cm proud (a nub past the cab in side view); absent, 0;
a hex grille's `angle` (rad) sets its bars' ± angle from the horizontal (flatter: wider diamonds, more rows; absent, 60°).
Optional `details` holds the car's fine contours (panel gaps, shut lines, creases, vents, grille bars, lamp internals) as strokes and patches drawn on its side, top, front and rear views; the detail-map system bakes them into height and cavity maps read at the skin's rest position, so they ride a crushed panel. A `"step"` stroke eases up over its width as a smoothstep (a straight ramp's kinks drew a dotted highlight along the hatchback's rocker); the arch bezels are derived from each lip, not typed (`arch.lip`).

The hardpoints place the openings and the lower body, each per car:

| Field | Meaning |
|---|---|
| `windshield` | Base `[y, z]` of the glass centre line and its widths at the base and at `windshieldTop` |
| `windshield.seat` | `true`, drawn only (set it in a `drawn` twin's `windshield`, so the cage's pane and door glass keep `base`): the pane's base row sits `WINDSHIELD_SEAT` (2 mm) over the drawn hood's top at every column along its bow, read off the hood's mesh as it stands (the hood as `hood.followGlass` bends it or straight at `hood.z0`; the bend's formula, `followedHoodTopY`, where no hood lies under a column), never above `windshield.base[0]` (`windshieldBaseY`; a hood ending in front of the glass seats it on its rear edge). The A-post's and the door glass's foot follow that base (`windshieldSideBase`); the post starts at the belt where the seat puts the base above it |
| `windshield.round` | `m`, drawn only (set it in a `drawn` twin's `windshield`, so the cage's pane keeps its plain 10 x 8 grid): the pane's top corners round to this radius (the glass's own outline, its black frit corners 1 cm behind as a backing, the chrome bead round the arcs; the base corners stay square on the cowl), and the A-post's front rail follows the arc into the roof (`windshieldSideX`; two more stations along it, `A_POST_ARC_TURNS`). The pickup sets 0.09. Absent: square corners, the post straight up the edge. The pane's grid is no longer 10 x 8 (rows and columns gain the corners' zone lines) |
| `windshield.domeFall` | 0..1, set in a `drawn` twin's `windshield` (the cage's pane keeps the style's `domeFall`): this pane's share of the roof's dome its top edge, and the A-post's front rail beside it, fall with; absent, the style's. Where the drawn roof's front rolls flat onto the glass top (`roofEnds.front`), the pane at the whole dome stands a dome's fall under the roof's skin at its top corners: the hatchback's stood 9.4 mm under at x ±0.52 (a 4 mm shell and 5 mm of air under its lip), at .75 it stands 4.3 mm. A row holds every style's 11 top-edge reads within 5 mm of its drawn roof by closest point, tucked under the lip or not |
| `windshield.postUnder` | Optional (m), drawn only (a `drawn` twin's `windshield`): the A-post's front rail tucks this far in under the pane's side edge, riding the pane's plan bow, and ends 2 mm under the pane's plane (`POST_UNDER_PLANE`: nearer it z-fights the pane's back, farther a slot opens that light finds at the pane's top corners), so the glass's edge lies over the post: no slit between them, the post no wider. The tuck comes in over the post's lowest third, the drop under the plane over its lowest sixth (the foot still meets the cowl). Absent, the post stands 4 mm off the edge. The sedan and the police set .02 |
| `bPillar` | The B-pillar's z band |
| `aPillarFoot` | Where the door glass's front edge meets the belt (z) |
| `aPillarTop` | Optional: where the door glass's front edge meets the cant line (z), its top-front corner. Absent, 5 cm behind the windshield's top; set it on a raked windshield so the window's front edge isn't a straight line from the foot |
| `aPillarSailGlass` | Optional, drawn only (a `drawn` twin key): with no `aPillarKnee`, the A-post's sail takes a station where the door glass's straight front edge ends at the glass's top, so its rear edge follows that edge instead of one chord from its middle to the post's top over a see-through wedge. That sail also tucks 8 mm back under the door glass (past its 7 mm rear chamfer), its face .5 mm proud of the glass's plane, so the glass's edge lies on it and no slit opens there. Absent, three stations (belt, middle, post's top). The sedan and the police set it |
| `aPillarOneLoft` | Optional, drawn only (a `drawn` twin key): with no `aPillarKnee`, the A-post and its sail are one loft (named `a`, no `sail` part; it takes the post's blackout tone for both), one ring a station across the sail's face and the post's, so no crease or seam runs between them. The stations are the sail's, the door pane's rows' (the sail's rear edge is straight between them, as the pane's) and the windshield edge's bow's by turn (`bowTurnSteps`, 8° a step), so post, sail and glass share samples. Absent, two lofts. The sedan and the police set it |
| `glassTop` | Optional side glass top (the DLO's top edge). A number: its drop under the roof (absent 0.075), the roof's side lip and the pillar tops following it. `[z, y]` stations (linear between, held past the ends, never above the cant line): the glass top follows them under a 0.075 lip and a painted fill (drawn only) closes the gap up to the cant line from the C-pillar to the A-pillar The drawn door glass's belt row sinks 14 mm into the door skin (`DOOR_SILL_SINK`), fading to nothing over its front 15 cm where the A-post corner stands over the sill; the sill bead stays on the belt. |
| `roofDrip` | Optional, drawn only: how far (m) the roof's side rolls out past the cant line (the side glass's plane) at its bottom. Absent 0.01, a drip lip the pillars' faces meet flush; 0 rolls the roof flush into the glass, no drip rail (the coupe) |
| `roofSection` | Optional, drawn only: `{ crown, blend, squareFront? }`, the roof's section from its crown down to its cant line as one curve, a cubic Bézier leaving the crown level and arriving along the side glass's plane (`roofArc`, six points a side, the vertex count unchanged). `crown`: its crown handle's share of the half-width (more: a broader top); `blend`: its side handle's share of the section's height (more: a softer roll into the glass). `squareFront` (m): over that run back from the roof's front end the curve eases (smoothstep, point for point) into the dome's flat top and rolled lip (`roofSquareShare`), so a flat windshield's top corners stay under the roof instead of falling with the curve and mirroring the key light (the trucks, 0.15). The crown height and the cant line stay where they are, so the side and top views keep their dimensions; `roofTopY` follows the curve, so the glass tops fall with it (`domeFall`); the pillars' tops drop onto the skin as the loft draws it (its chords between rings, its rolled lip over `squareFront`), 2 mm under it, instead of sliding in. Absent, the dome's flat top and its rolled side lip |
| `camera` | Optional cameras, car frame as drawn (a class lift included): `hood` `[y, z]`, the hood view's eye, just over the bonnet and ahead of the windshield base (`car-variants.test.ts` holds it there); `third` and `far` `{ dist, height, aimUp }`, the chase and far chase eyes behind and over the car's origin and their aim point's height. Absent: `PLATFORM_CAMERA` (the 4.2 m sedan's). Shoot them with `scripts/headless-frame.mjs --hash 'scene=race&car=<id>' --view hood\|chase\|far` |
| `belt` | Side-glass sill: half-width `x` (one value, or `[z, x]` stations where the sill narrows toward the tail), and height `y` as `[z, y]` stations (linear between, held past the ends), so a beltline can rise toward the tail |
| `shoulder` | Optional drop of the body side's widest line under the profile belt (m) as `[z, drop]` stations, linear between them and held past the ends; absent: `FEATURE_DROP` (0.1). A smaller drop gives a higher, tighter crest: the roll above it keeps its out radius and still rises to the deck edge. Feeds the cage too. The coupe sets one: its haunch crest rises from the tail corner to the quarter window's point, then runs under the rising sill to the door |
| `rocker` | The body side's lowest line; under it the sill turns in to the floor pan. It rides up with `underside` |
| `sillTurn` | Optional (m), drawn only: the sill turns in at most this far under the rocker, so the side ends in one edge. Absent, the cage's turn (18 mm), whose face looks out under the side. A torn arch or quarter panel flies as its drawn shell, so setting it is a sim change (`torn-shapes.test.ts`). The coupe sets .004 |
| `underside` | Optional floor pan height as `[z, y]` stations (linear between, held past the ends): the underside's rise to the nose and tail. Absent, the floor is flat at `dims.rideHeight`. A `drawn` twin may set its own (the coupe's leaves out the traced floor's step under the door, so its sill runs straight between the arches); the cage keeps the style's, but a torn door, arch or quarter panel flies as its drawn shell, so giving a style one is a sim change (`torn-shapes.test.ts`, a REPLAY entry) |
| `door` | Front doors: hinge axis `hingeX`, `hingeY`, `hingeZ` at the A-pillar, `length` hinge to trailing edge, skin ±`halfHeight` about the hinge, and `aperture` `[z0, z1]`, the body's door cut (the skin covers it, 2 cm past each end). The skin's inner face is one plane 5 cm inboard of the outer face's mean x (a rim following the side's waves folded the cabin-side fan 12-15°), and each face cell splits on the diagonal that folds least. The door glass rides the door; its rear edge stands 1 cm under the drawn B-pillar's front edge at the belt and the top (`pillars.b`, else the `bPillar` band), whatever the door's length, so put the trailing edge at the B-pillar. The mirror seats itself on the door skin at `mirrorY` over the hinge and `mirrorZ` behind it (default 0), drawn to reach `mirrorReach` out, ±`mirrorHalfDepth` deep |
| `arch` | Wheel-arch opening radius about each hub |
| `hood` | Bonnet span `z0` (cowl) to `z1` (nose) and its hinge `origin` `[y, z]`. The drawn hood rests on the fenders: its edge 6.5 cm inside the station's half-width, 3 mm over the fender top beside it (a groove, not a step), its centre line `yBelt` + 2.8 cm |
| `bumpers.front`, `bumpers.rear` | Group `seat` (height, distance from the middle), `fascia` section `[y, out]` top to bottom, `span` (half-width), and `wrap`: the `|x|` where the fascia's corner starts sweeping back (`from`) and how far its end sweeps (`back`). Optional `wrap.end` `{ corner, stand }` (drawn only; the coupe's chrome bars): a lofted end instead of a corner held inside the body. The face runs straight to `from`, then a quarter-ellipse corner `corner` m deep turns onto the body side, and the end runs on along it to `back`, its face `stand` m off the skin. The section keeps its face and thins its hidden back round the corner. The fitter doesn't write `end`. These fields are the contact cage's bumper (`makeBumperGeometry`) and the shape the drawn cover is styled on; the car draws the cover itself, fitted from them over its skin (**Bumper covers**, below). Optional `top` and `edge` (drawn only): the cover's seam, its top edge on the end face and its edge on round the corner to its foot; `foot` (drawn only): single points of the cover set by hand where the fit leaves one standing out, [ring, row, \|x\|, \|z\|] |
| `seats` | The driver's H-point `front` `[x, y, z]` (he sits on −x, the passenger mirrors him) and the rear bench's `rear` `[y, z]` on the centre line, or `null` with no rear row (the regular-cab truck). The drawn seats, the seated driver and the sim's seat read it |

`car-styles/platform.ts` exports the values the first bodies shared as `PLATFORM_HARDPOINTS`; a table spreads it and overrides
what its car changes. Every hardpoint but a tow hitch and exhaust tip reaches the collision cage or a sim reader (the greenhouse pillars,
the sill, the arches, the hood's pose, the bumpers' fascia, a push bar's box, the front doors' slab, a torn bumper's box), so moving one moves the sim: re-pin and bump `REPLAY_VERSION`.
A push bar's box in the cage and its drawn tubes fold back onto its bumper's face as the bumper crushes, `PUSH_BAR_FOLD` (4) times as far
(`barReach`): a stated estimate, since no fold stroke or load is published for any police push bar
(`.extraResearch/perplexity/2026-10-31-push-bar-fold-frontal.md`); its tube and brackets are taken to yield at about a quarter of the crush-can load.
Both read the crush between the bumper's two corner masses along the car, and the cage's box stands on its bumper's face read at the box's own x, so an offset hit that draws one end of the face back draws that end of the bar with it; a reset puts the drawn bar back at its rest reach. The cage's box folds to nothing, the drawn bar never flatter than `PUSH_BAR_DRAWN_MIN` (4 mm) ahead of the face, since tubes and pads lying in the fascia's plane z-fight with it.
The pair contact's reach past the outlines (`crushedSoFar`, how far a car's faces have backed off in the hit) counts the bar's fold as well, rounded up to the cage lattice's step: a cruiser that taps a car at a few m/s folds its bar 9 cm in one slice, and without that reach the outline stood further off than the contact looked, so the tap was only the rows' hit (no pair contact, no push-apart, no highlight touch).
The greenhouse header bars follow the roof: a drawn header bar's top never stands above the roof skin over its ends, and the cage's
two header boxes (it draws no bars) put their tops on their glass's top edge, front and rear alike. The drawn
A-pillar is a rounded post along the windshield's edge, 6 cm wide in side view whatever `aPillarFoot` / `aPillarTop` say, its top
held under the roof skin; where the door glass's front edge lies further back, a sail panel fills the gap at the same height (the
cage keeps its box between the windshield and the door glass).

The drawn parts (optional, drawn only while attached: no cage build reads them, so adding one never moves the sim; a torn part flies and collides as drawn) dress a body without a
new mesh: each is merged into the mesh it stands on and moves with it.

| Field | Meaning |
|---|---|
| `hood.bulge` | Raised centre bulge on the drawn hood from `z0` to `z1`, `width` across, its top `rise` over the lid, easing into it at both ends. `scoop` (`inlets` 1 or 2, mouth at `z`, `width`, `height` over the bulge) rises toward a mouth facing forward, drawn dark. Merged into the hood (`withHoodBulge`): the bonnet's skin crushes it. `round` (m): rolled flanks (S-curve over that width) instead of the 5 cm chamfer; absent = chamfer. `cowlRamp` (m): the cowl end eases in over that run instead of 0.15. `cowlWidth` (m): its width at `z0`, narrowing linearly to `width` at `z1`; absent = `width` throughout. `groove` (m): a V groove that deep, 6 mm wide, down the crest's centre line (a twin pod, in line with a twin scoop's rib); absent none. `mouth`: the pod stands at full rise to `z1` and ends square, its front cap a forward face that `details` (view `"front"`) draw the intake mouths on; absent, the nose eases in over 0.15. Its rings are 16 even intervals plus each ramp (the cowl end's, the nose end's unless a `mouth`) cut in six: a rolled flank's slope rises 30° over a ramp, so on two intervals the flank's cells twisted 14-17° (a 13° ripple on the coupe's hood) and on six each ring turns under 9° |
| `hood.kind` | `"lid"` (default) or `"clamshell"`: the drawn lid laps the body's deck edge and shoulders 1 mm clear down to a side shut line on the fender top, where the drawn body's shoulder steps 3 mm in under the lid's edge (a groove, ramped in over 2 cm inside each lid end on body slices of its own) |
| `hood.crown` | `[drop, at]`: the drawn hood's top is a parabola across x, `drop` (m) under its centre line at \|x\| `at` (m), so its centre stands `drop·(w/at)²` over an edge of half-width `w`; drawn in four chords a side (default: the deck lid's 2.1 cm bow, its outer point over the deck's crown). Drawn only: the cage keeps the plain lid unless `hood.cageCrown` |
| `hood.groove` | `[out, down]` (m): over the open bay, the fender's deck edge beside a lid hood stands `out` outboard of the hood's edge and `down` lower, a shut-line slot onto the bay wall instead of the fender meeting the skirt flush. Keep the moved point under the deck-edge-to-shoulder chord (about 0.38 m down per m out) so the drawn ring stays inside the cage's. Drawn only |
| `hood.nose` | `[drop, radius]` (m): the drawn hood wraps the nose. Its deck ends `radius` short of `z1`, folds over a `radius` bend (3 rings), and runs down the nose's face at `z1` (2 rings) until its edge stands `drop` under the deck's edge, onto the grille's top. The fold keeps the hood's own dome. Where the bend is tighter than the 6 cm skirt, the skirt and underside points under the bend's axis run straight on from the deck's last ring behind the nose (1 mm a ring), instead of turning past the axis and doubling back over the hood's side walls (z-fighting). The rows that read the hood's edge along its length read only the deck's rings (`userData.deckRings`). Drawn only: the cage keeps the plain lid |
| `hood.inset` | `[nose, cowl]` (m), with `hood.crown`: the drawn hood's side shut line stands that far inside the station's half-width (default 0.07), linear from `cowl` at `z0` to `nose` at `z1`. The fender's top edge beside it moves in with it at its own height, so the fender top runs flat out to the shoulder; the hood keeps its crown on the centre line and its edge at the fender's height, its dome steepening to meet the narrower edge. Behind `z0` the fender edge eases back to 0.07 over 30 cm. The hood is drawn only: the cage keeps the plain lid width and deck edge (a raised fender top stood 1.4 cm outside the cage ring); its hull holds the shoulder-top points at the rear half of the hood's span through its decimation, which took the fender top for one long chord that read 3-4 cm off the drawn fender |
| `hood.followGlass` | `gap` (m), drawn only: the drawn hood's rear edge runs `gap` in front of the windshield's base along its plan bow (a negative `gap` tucks it under the glass), fading back to straight in a smoothstep over 30 cm (no kink where the bend ends); absent, straight at `z0`; a `clamshell` hood's edge eases back to `z0` over 10 cm in x past the base's corner, so its wrapped skirt keeps the body's shut ramp. It moves the hood only: the pane follows it through `windshield.seat` |
| `hood.calmPan` | Drawn only: the hood's hidden inner pan (the skirts and the underside) lays its gentle folds flat (3-15°, the band where a fold beside one the other way reads as a ripple), a station going onto its neighbours' chord while it stays within 8 mm, so what is left folds sharply or not at all, as a stamped panel's bend lines do. Absent, the pan follows the lid's own curve (a nose's S-turn in plan and belt folds both ways there). The sedan and the hatchback set it |
| `hood.cageCrown` | With `hood.crown`, `true`: the cage's hood lid takes the crown's rise too (its plain width and dome points kept, its edge on the deck edge's height, 12 mm under the plain lid's, as the drawn hood rests on the fender), so what other cars and the dummies stand on is the drawn dome, not a flat lid 4-5 cm under its centre line. Absent, the cage keeps the plain lid. The sedan sets it (the police inherits it) |
| `boot.lip` | Ducktail kick: the deck lid's top rises `rise` at its rear edge, or the tailgate's top edge kicks `rise` out, easing in over `depth` (a quadratic). `rings`: where its drawn rings stand as shares of `depth` in from the edge, ascending to 1 (default [0.5, 1]); the quadratic's chords turn gentler with more (the sedan's four turn under 8°, where two turned 17° beside the tail fold's chords). A deck lid that ends on the deck keeps its side edges down on the quarters: the lip rises between them, so the shut gap keeps its width to the tail |
| `boot.deckRings` | Drawn only, deck lids: the deck's plain ring intervals (default 10). The sedan's 6 pay for its four lip rings and two tail-fold rings in triangles |
| `boot.drop.steps` | Drawn only: the tail fold's ring intervals (default 3, a 30° turn a ring); more turn it gentler so the rolled corner's cells twist less (the sedan's 5). The cage keeps 3 |
| `boot.flush` | The drawn deck lid seats on the deck edge like the hood (its edge a groove over the deck edge, 5 mm wider than a plain lid), not a step up off it; the coupe's and the sedan's ducktail lid. Drawn only: the cage keeps the plain lid |
| `boot.halfWidth` | Drawn only, `flush` lids only: \|x\| (m) of the deck lid's side edge, held under the profile's own (half-width less 7 cm); the body's boot hollow narrows with it, its rim 1 cm outboard of the edge and at the closed deck edge's height (a cap that does not bind, the sedan's .7, leaves the rim on the closed deck's edge, never outboard of it), so the quarter top reads as a flat strip outboard of a groove, 3 mm under the lid's edge as the fender beside the hood does. The coupe's reference seam is .54. Absent, the lid runs to the deck edge and the hollow's rim drops 1 cm under the closed deck's edge. The cage keeps the plain lid and its closed deck |
| `boot.crown` | `[drop, at]` (m): the drawn deck lid's top is a parabola across x, `drop` under its centre line at \|x\| `at`, so its centre stands `drop·(w/at)²` over its edge (the shut line, unchanged); one dome point a side, so no vertices are added. It eases in over 25 cm from the lid's front edge (which tucks under the rear glass's base) and back to the plain dome over the tail fold. Drawn only: the cage keeps the plain lid |
| `boot.edgeRoll` | Drawn only: the lid's or gate's side edges round over this radius (m) into its skirt; absent, a sharp corner. A tailgate rolls in one chord a side. A deck lid's roll is built square to its edge's run (its width and turns read across the edge as it tapers in plan and rises into the lip, the fold's narrowing undone first) in two chords a side, three equal turns: at the sedan's lip the top meets its tapering side at 100°, which one chord could not split under 50°. Its six roll lines shade round |
| `windowTrim` | `"chrome"`: a chrome bead (1 cm across, 5 mm proud) round every pane's border. The car's own: the door windows' surrounds (front pillar, top, rear edge) and the quarter frames are one body mesh whose points ride the drawn body vertices nearest them (`trim-ride.ts`: the wrinkles and caps the paint takes are the trim's too), so a torn door leaves it and a broken pane never leaves it floating; the windshield's and rear glass's frames follow their pane's cage. The door keeps only its sill (the glass's belt edge, open ends where it meets the surround), which follows the door's paint and flies with it at its rest shape. The sill and the door's side moulding are the door's, so the sim's torn-door box reads them. Drawn only otherwise |
| `chromeStrips` | With `windowTrim`: chrome strips on the body side, side-view `[z, y]` polylines `width` tall on both sides (rocker mouldings, a door handle bar). A strip wholly inside the door aperture rides the door's trim mesh, any other the body's, seated on the drawn body mesh's own triangles and bent at its rings (`makeBodyChromeStrips`); no draws added |
| `roof.rails` | Two dark rails at \|x\| `x[0]`..`x[1]` over `z` [rear, front], their tops `rise` over the roof at their inner edge |
| `roof.spoiler` | Body-colour wedge off the roof's rear end over `z` [tip, front edge]: underside at `y[0]`, top `y[1]` at the front edge, ±`halfWidth`. `ends` [slope, taper]: the top's side ends `slope` inboard of the underside's (ends sloping down onto the roof's lip), the tip's ends `taper` inboard of the front edge's (corners cut in plan). `round`: the tip's corners on a quarter ellipse in plan. `crown` (m): the top's middle stands this much over its sloped ends'. `bow` (m): the front edge's middle stands this far behind its ends in plan (the hatch's follows its rear glass top's bow, over a roof end bowed with it by `roofEnds.glassBow`) |
| `roof.spoiler.gate` / `.lip` | A roof-hinged `boot`'s liftgate: `gate` (m) the z of the shut line across the spoiler, the share behind it rides the gate (the hatchback's whole spoiler, `gate` on the roof end; the wagon's tail slab). `lip` {drop, depth, halfWidth} (m): a flange box on the gate, its top on the slab's underside, hanging `drop` below it and `depth` behind the shut line, ±`halfWidth`: it laps over the rear glass's top over its dome-fallen corners; the slab's shut-line ring stays the roof share's. Absent: none |
| `roof.glassPanel` | Dark panel a few mm proud of the roof over `z` [rear, front], `width` across |
| `pillars.b` | The drawn B-pillar's side-view band: `width` [belt, top] (z) and optional centre `z` [belt, top] (a leaning post, e.g. a front door frame whose rear edge leans into it); absent `z`, centred on `bPillar`. Absent: the `bPillar` band, its top 3 cm narrower. Either way the door and quarter glass tuck 1 cm under its edges at the belt and the top |
| `pillars.divider` | The drawn post at `midPillarZ`: `width` [belt, top] (z) and optional `z` [belt, top] (a leaning post). Absent: 0.08 / 0.07 wide, upright at `midPillarZ` |
| `pillars.rearFoot` | Drawn only: [x, y] (m) of the plank rear post's (no `cPillar`) foot beside the rear glass's base, on the body's shoulder: the post fans its foot out from its bottom edge to it, covering the cabin's opening behind the quarter glass (the hatchback's dark wedge). Absent: no fan. The cage keeps its post |
| `boot.postShare` | Drawn only, a roof-hinged gate: [foot, head], the share (0..1) of each D-post's width from its rear-glass edge that rides the gate. The post's one section is cut there at every station (`cutSection`), so the body's front piece and the gate's rear piece share the cut points to the bit: a flat cut, no lap or groove when shut, a closed box with its head ending in the spoiler's slab when open. The cut must lie on the section's flat outer face. Absent: the whole post stays on the body (the hatchback's: its popped reference keeps its D-posts) |
| `pillars.aSeat` | Drawn only: y (m) of the deck under the drawn A-post's foot, where it lies under the belt. A skirt (the foot's crowned outer face, two quads a side) hangs straight down from the foot to it, so the cabin never shows through the gap between the foot and the cowl/fender. Absent: none. The coupe sets 0.87. The cage is unchanged |
| `pillars.aCrown` | Drawn only: the drawn A-post's outer-face crown as a share of its width (absent 0.13; the `aSeat` skirt carries the same crown): its edge normals fan across the face from the side glass to the windshield, less reads a flatter plank, more a rounder post. The pickup sets 0.25. The cage is unchanged |
| `pillars.glassBar` | Drawn only: a slim divider bar standing 2 mm off the side glass, from 2 cm under the belt to the glass's top, then up into the roof's side: `width` [belt, top] (m) about its centre line at `z` [belt, top] (a sedan rear door's black divider). A flat strip of 4 triangles a side, toned by `blackout.divider`; no cage post (unlike `midPillarZ`). Absent: none |
| `blackout` | Parts drawn gloss black by the paint's `primer` attribute: `a` (A-post), `sail`, `b`, `divider`, `rear` (the pillar to the rear glass; `"matte"`: black at black plastic's roughness, no clear coat), and `cowl`: the deck from 5 cm under the windshield's foot to 5 cm under the hood's rear edge (put `hood.z0` ahead of `windshield.base` to show a strip) |
| `privacyGlass` | Dark-tinted `rear` and `quarter` panes (`true`); `"matte"`: also rough (0.4), so the pane reads a dark blur, not a sharp mirror |
| `paintFinish` | Drawn only: the body paint's `roughness`, `clearcoat` and `clearcoatRoughness` (the hood, lid and doors too); absent the platform paint's (0.42, 0.72, 0.24), which the panels of a service car's body on a pickup wear too (`present/service-shells.ts`). The coupe's (0.55, 0.5, 0.45) is a softer sheen |
| `quarter.drawn` | Drawn only: the quarter glass's own rear edge (`zRearBot`, `zRearTop`) for its pane, chrome trim, belt rail, sail (`cPillar`, its `pinch` rounding from this top corner) and tip panel. The cage's C-post and belt rail and the thrown dummies' quarter pane keep `quarter`. The sedan sets `{ zRearBot: -1.26, zRearTop: -0.88 }` over its cage's -0.88/-0.88 (its belt rising to 1.045 there, drawn only behind z -0.9); the police inherits it |
| `cPillar` | The C-pillar drawn as a sail instead of a flat post: lofted from the haunch's shoulder (tangent to it) up to the rear glass's side edge and the roof, its front on the side window's line, its rear end 4 mm ahead of a deck lid. `tip` [y, z]: where that line meets the belt behind the quarter glass, with a gloss-black panel on the glass plane filling the gap. Absent `tip`: the line is the quarter glass's rear edge. `flush`: along the rear glass the sail's head laps 11 mm in over the drawn glass's side edge (round at its top corners), standing 5 mm on the glass where it has fallen with the dome, and arriving level across it (one broad pillar rolling into the glass) instead of a rounded buttress beside it; on a curved roof (`roofSection`) the roof-end ring lies on the roof end's own chords, its head in over a round top corner's arc at `corner` (share of the arc from its side end, 0, to its top end, 1; absent 0.5, mid-arc) and its ring bowed with the roof's end. `flat`: on the haunch each section runs straight from its head down to the point where that line touches the body's section (the most outboard reach per drop), its foot sunk 2 mm. That makes one broad, flat fastback panel that leaves the body tangent, with no hump, fin or crease (the coupe's). The roof-end ring and the sweep onto the window line keep their shapes; on a curved roof the rings ahead of the roof end ease their head from the roof end's out to the post's top (linear in z), so the sail does not fold across itself at the roof's rear corner; its haunch stations space evenly up to the roof end (no sweep station between, where the head turning in round the glass's corner folded the face 40°). `pinch` (m): the window's line rounds over from its tip into the glass's top line this far ahead of the quarter glass's top corner (one quadratic through that corner, which keeps the straight edge's slope at the tip); the sail runs forward to its end with a ring mid-curve, its head holding the post's top corner ahead of it, and along the line its foot is a 2.5 mm bead standing 5 mm off the glass instead of the post's 25 mm round, so the window narrows to a sharp point (the glass shows within 1 cm of where the line rises out of the body). Where the tip sits is data: a tip under the body's top shows the point where the line rises out of it |
| `cPillar.pinch` (sail), `cPillar.sweep`, `cPillar.bead`, `cPillar.railRun`, `cPillar.dEnd` | With `windowTrim` `"chrome"` and no `tip`, the drawn quarter glass and its bead round their rear edge on that line too (`pinchedLineZ`), running up to `PINCH_CLEAR` ahead of the sail's toward its front, so the sail's edge (one chord from its ring at mid-curve to its front) lies under the bead; without trim the pane runs on square behind the sail. `bead` (drawn only, absent off): a pinched sail's inner face holds the head's depth to mid-face before thinning to the foot's bead (thinning all the way bowed it out 36° where the section turns into the roof's end), and ahead of the quarter's top corner its head is a bead too, so its front ring stands within 1 cm under the glass's top line where that line is the cant (the post's round hung 44 mm under it). The sedan and the coupe set it. `sweep` (m, absent 0.15): behind the window's point the sail's foot drops onto the shoulder over this run; a straight point standing over the deck needed a short one (0.02) or a see-through wedge showed under the foot; the sedan's rounded end (`dEnd`) sets 0.15 (one 2 cm chord turned 64°). Every drawn belt rail's foot reaches down to the body's deck where the sill stands higher over it than the rail's 2.5 cm (other styles byte-identical). `railRun` (m, drawn only): the belt rail runs on this far behind the quarter glass's rear point (`quarter.drawn.zRearBot`), under the sail's foot, closing the see-through slit there; absent, it ends at the point. The sedan sets 0.15; the police inherits it. `dEnd` ([radius, z], m, drawn only, with `pinch`): the side window's rear end rounded: its line leaves the belt on an arc of `radius` tangent to the line's start, the arc's rearmost point at car `z` (ahead of the tip); the sail covers the glass behind it; absent, the line meets the belt in a point at the tip. The sedan sets [0.0275, -1.249]; the police inherits it |
| `cPillar.rollShare` | Drawn only (0..1, absent 1): the share of the roof end's roll a flat sail's rings behind the roof end carry (the `blend` run's weight scaled by it). A `flush` flat sail's end ahead of a deck lid carries none: it lies on the deck beside the lid (`layOnDeck`), climbing to the rear glass at its head, so no end wall stands there. The coupe sets .55, which shares the change of shape evenly between that end and the roof's roll; less keeps a widened roof end's bulge off the haunch. Rings at and ahead of the roof end are unchanged |
| `cPillar.reachLip` | Drawn only (0..1, absent 0), a flat sail on a `roofSection`: ahead of the roof end the sail's outer face takes the roll end's own section, carried from its foot, cant lip and head onto each ring's foot, the roof's cant point at that z and its head, so it reaches the cant lip at the cant line instead of a chord to a head tucked under the roof's edge |
| `cPillar.cageSail` | `true`: the cage's C-post is the sail's own loft (the drawn post's corners), not the flat box between them, so a tyre above stands on the bulge it sees; the decimation keeps the sail's two outer crown points per ring (`userData.hold`, taken through `cageSourceOf`), and their count raises the hull's vertex target (`CAGE_KEPT_VERTICES` in the vehicle point capacity), so they cost the rest of the hull nothing. Absent, the flat box. The sedan sets it (the police inherits it) |
| `bumpers.front.trim`, `bumpers.rear.trim` | `"body"` (its body colour, painted finish), `"chrome"` or `"black"`; unset, the car's accent trim. A player's bumper colour still recolours it |
| `bumpers.rear.hitch` | Black tow-hitch receiver under the rear bumper's middle |
| `bumpers.front.level`, `bumpers.rear.level` | Knocked loose, that bumper sags but does not roll about the corner it hangs by (`posePart`); a torn one leaves the car so. Both of the wagon's: rolled 10° the front bared 184 cm² of skin at the arch, rolled 8° the rear 18 |
| `bumpers.rear.plate` | The number plate's centre height (m, car frame; drawn only); absent, `PLATE_RISE` (3 cm) over the bumper's seat. `plateFace` {`out`, `color`}: the plate's rear face (m, as `fascia`'s out) and colour; absent the platform plate's (0.09, cream), or `PLATE_PROUD` (6 mm) past the fascia's farthest out over the plate's height where that stands out beyond 0.09 (the pickup's 0.088 and the monster's 0.09 fascia put the plate coplanar or 2 mm off its face) |
| `bumpers.rear.band` | `[bottom, top]` (m, car y; drawn only): the fascia rows whose height lies in it are lofted again along the bumper's own path, 3 mm off the face (`BAND_PROUD`: 2 mm and under z-fights at chase range) along each row's normal (a horizontal run stands off too) and black (the `fitting` tone), a diffuser band with crisp edges on the rows that bound it; it tears off with the bumper. The sedan's is `[0.23, 0.41]`. `bandHalfWidth` (m; a `wrap.end` bumper): the band stops at the last ring whose face point lies within that half-width, so the corners stay body colour (the sedan's 0.55); absent, it runs the whole bumper |
| `grille` | The style's own front grille (drawn only while attached: it tears off with the front bumper, and a torn grille flies and collides as drawn): centre height `y` and face `z` (m, car frame; absent `z`: the platform grille's face), `size` [w at the top, h], `bottom` its width at the bottom (a trapezoid), `round` its corner radius, `kind` `"bars"`, `"slats"`, `"mesh"` or `"hex"` with `count` bars or slats, a round `badge` of that radius, `finish` `"black"`, `"chrome"` or `"body"`. `bezel` (m): a chrome frame that wide round the grille, 3 mm proud; absent none. Absent `grille`: the platform grille |
| `exhaust` | `tips` 1 (at `x`) or 2 (at ±`x`) at height `y`, `size` [w, h], `shape` `"round"` (oval) or `"rect"`: chrome with a dark throat, ending 4 mm inside the rear bumper's rearmost face (nothing stands past the tail) |
| `door.mirror` | The style's own mirror: `cap` `"rounded"`, `"box"`, `"tear"` (the rounded cap tapering to `taper` of its section at its rear face, its inner face held, the glass shrunk with it) or `"nose"` (the same taper toward its front face, the glass's rear face full), `size` [w out from the door, h, d along the car] (default 0.16 × 0.10 × 0.08), `finish` `"body"` (the door's paint, a look's door colour too), `"black"` or `"chrome"`. Its foot sits on the door/A-pillar skin at the seat, a stalk runs out to the cap where the cap leaves room, and the cap's outer face is at `mirrorReach`, drawn at its real size. Unset: the platform mirror, x-scaled to the reach. Drawn only while attached: the sim's mirror reach, seat and rest box are the platform's either way, and a torn mirror flies and collides as its drawn mirror. `lift` (m): head on a pedestal that far above the seat. `stalk` (m): the foot's length along the car, a slim post under the head; absent = 0.7 of the cap's depth. `neck` (m): the foot reaches that far under the head's bottom, an arm holding the head up (the monster's 14 cm head on a 4 cm arm); absent = the foot hides behind the head. `mount` `"glass"`: the seat stands on the door glass's plane at `mirrorY`/`mirrorZ` (which may stand over the door skin's top) and the foot leans with the pane, as the trucks' tow mirrors on the glass's front corner. `round`: the cap's edge radius as a share of its smallest side (absent 0.35). `taper`: a tear or nose cap's small face's section as a share of its full one (absent 0.6); the hatch and SUV set 0.8, fuller pods |
| `door.hingeTop` | Drawn only: the door skin's top edge at its hinge cut (car y). Over the hinge end's slope the skin's rows close down toward the bottom one so the top meets the fender's deck edge there instead of standing over it as a fin. Absent: the slope alone. Every door's face between its edge rolls rides the body ring's side rows (`drawnSideRing`: shoulder, feature line, tuck rows, rocker, with the arch flare), lerped between the two cuts, so at each cut the door and the fender share one facet line |
| `door.hingeRun` | Drawn only, with `hingeTop`: the run (m) back from the hinge cut over which the skin's top rows close down to `hingeTop`, eased (absent: the hinge end's slope, 0.11, closing linearly). A longer run turns the closing's two bends gentler, so the skin's rim shows no wave there. The monster sets 0.2 |
| `door.proud` | The door skin's outer face stands this far (m) over the body side inside its cut (drawn, but a torn door flies as its drawn shell and a hung door's lift reads its box, so the stand is sim: `torn-shapes.test.ts` pins them) (absent `DOOR_PROUD`, 2 mm: flush within 2 mm across the flat panel, `door-flush.test.ts`; the sim's slab keeps `CAGE_DOOR_PROUD`, 3 mm, so the cage did not move, and neither did the mirror: `mirrorSeatX(style, true)` seats the mirror, its sim base `mirrorBaseX` and a torn mirror's start pose on that stand, so the drawn arm root stands 1 mm off the 2 mm skin); 0: flush, the shut line a groove only. The coupe sets 0. Each style's cut ends carry a shut-line groove in its `details` |
| `door.lowProud` | Drawn only: under the lowest body-ring row the skin carries, its outer face stands no less than this far (m) over the body side, easing in from `proud` at that row to this at the door's bottom edge, tapering in over the cut's ends like `proud`. The cut's ramp barely leaves the side down there, so a flush skin z-fights it. With it set, the skin's cells under that row turn their diagonal on the hinge half, so the lift reaches the same share of both end cells (same vertices and triangle count). Absent: `proud` all the way down. The coupe sets 0.005 |
| `door.shutCrease` | Drawn only: at each end of the door cut the body ring on the panel side gets its own copies of its points from the crown to the rocker for the cut's ramp, so the fender and quarter shade from their own faces up to the shut line, not rolled off into a round cap by the ramp (no triangles added; the coupe's +32 vertices). Absent: one smooth normal across the ring. The coupe sets it |
| `arch.lip` | Each wheel arch's lip: a strip round the opening's edge, its crown `flare` (m) proud of the body side, faired into the skin `width` out and rolled under the edge into the well, down the opening's sides to the rocker. `square` squares its outline (a superellipse round the round opening) and its face: a box flare; its stations share out the outline's turn and its length (`LIP_TURN_SHARE`), so no joint turns 20° (by equal angles its corners turned 34°). `band` gives the round outline that stepped face (flat crown, its outer edge stepping down over 1.6 cm): a raised flare band, its crown's inner edge split so the paint ends there and the well's tone begins (blended, the tone passes bare steel: a pale strip). `cladding` (m, wagon 0.04) darkens the paint that far past the lip's toe in the detail map: the reference's black arch trim. Its underside is the well's tone over the opening only; where a square outline stands out over the skin it is paint. Merged into the body, seated on its drawn loft (`archLipGeometry`); it peels and tears with its arch's panel, which flies as that drawn shell (`boxShape`): the lip's size is sim for a torn arch panel (`torn-shapes.test.ts`). Every lip flares at least 10 mm (`arch-bezel.test.ts`; the first hatchback's 9 mm read as no bezel), within the dims' width bound (a lip standing more than 2.5 mm out of `dims.width` fails the dimensions row: the coupe and wagon stay at 12 and 17 mm). Its bezel strokes are derived, not hand-typed (`archBezels` in `car-detail-map.ts`, along `lipPath`): a dark roll at the opening's edge (cavity .85, which carries to 80 m), a bright 5 mm bead on the crown, a soft seam where the lip fairs into the skin Optional `flushEnds` (the pickup's) lays the strip's two end rings flush with the skin, so a tall flare does not end in an open face. |
| `arch.rise` | The opening's crown height over the hub as a fraction of `arch.radius` (absent 1, the round opening), in the cage and the drawn body alike (collision is what is seen). Under 1 the opening is an ellipse, as wide at hub height, its crown lower; the drawn lip follows it, the fender flare and the dark well liner stay round over it. The monster sets 0.83 (crown 8 cm lower; with its lip's `inset` 0.03 and `width` 0.09 the visible opening tops out where its side reference's does) |
| `arch.feet` | Drawn only: `"points"` (the coupe): the low side points of the plain ring outside each leg move along the side onto the leg, so it drops straight to the rocker with no ring added, and its lip's feet seat on the side alone (every other style's still read the floor pan just under the rocker, up to half a metre inboard; their torn arches fly as drawn, so curing it needs a REPLAY entry). `true`: each opening's front and rear edge gets a ring either side of it, 4 mm apart (`ARCH_FOOT` either side), so its legs drop straight from the arc's foot to the rocker under the lip's legs. The nearest plain station within 6 cm outside a leg (`FOOT_SNAP`; never a knot) moves onto its outer ring, so a leg usually adds one ring. Absent, each leg spans the gap between its nearest stations (7-13 cm) as one facet, leaning out up to 5 cm at the rocker. The cage keeps its rings. The sedan sets it (+4 rings); the police inherits it |
| `ringSplit` | Drawn only: `[z0, z1]` (m). Every body loft gap whose middle falls in that range gets an extra ring there. Use it where the flank turns hard between stations, as the side rows lift onto an arch's flare. The cage keeps its own rings. The sedan sets `[1.4, 1.57]`, splitting the front arch's two gaps over z 1.39-1.58 (+2 rings, 46 vertices). The police inherits it |
| `bareDoorCut` | Drawn only: inside the front door's cut (between its feathered edges) the loft keeps only its knots' rings, none of the plain stations: there the ring is the bare sill and floor, straight along z under the door skin. The cage keeps its rings. The sedan sets it (7 rings fewer, paying for its `arch.feet` under its triangle budget); the police inherits it |
| `wheelTub` | A bed's wheel tubs (pickup, monster): over each wheel whose liner stands in a tub floor, a half cylinder `rise` (m) over the floor, `length` along the car, `width` in from the bed's side wall, in BOTH builds. The cage merges them last, so every other cage vertex keeps its id, and keeps them out of its hull's decimation: the hull is decimated exactly as the body without them, then the tubs' vertices follow it whole (`CAGE_TUB_VERTICES` of room past `CAGE_VERTICES`). Absent, the drawn body's hump hugs the liner (below) |
| `tubWall` | A tub's rim width (m): how far in from the body side its side wall's top edge stands, seen from above, in both builds; the wall leans out to it from its foot, which stays 0.06 in (the wheel tubs, liners and boot hollow meet the foot). Default 0.06; the pickup and monster 0.04 (a thin bed rim). The pickup's rim stands over the dummies' default 1 m proxy belt, so it needs its own `proxyBelt` (1.3) to keep the bed open in their world |
| `bayFloor` | The engine bay trough's floor height (m) under the hood (`bayTub`), which the bay set and the bay-paint row read. Default 0.28; the pickup sets its floor pan's 0.34, which stands over it, and the monster 0.36 (its 0.34 pan plus the cage sill corner's 2 cm rise, so the trough's floor corner stays inside the cage's ring) |
| `bayFront` | The engine bay trough's front end (m, car z). Default `hood.z1` − 0.08; the pickup's hood wraps its nose at 1.92 (`hood.nose`), and its bay stays at 1.78, off the profile's dense nose rings (each bay ring adds its two wall-top vertices) and clear of the cage's sill corner there |
| `domeFall` | How much of the roof's dome a raked pane's top edge falls with (`domeFall`), and the posts riding its edges with it. Default 1; the pickup 0.25 (its boxy cab): at the whole dome its windshield's top corners turned 3.1° and mirrored the garage's key light into a bloom blob in the landing iso, at a quarter 0.76°. Its roof now rolls onto the windshield's top (`roofEnds`), which leaves the dome no camber there (0.03°) |
| `roofEnds.flush` | Per end (`rear`, `front`, 0..1), the share of the drawn roof's 9 cm side-lip reach that end tucks in at the end itself, fading out over its `roofEnds` run, so a boxy cab's roof corners sit flush over its posts. Default 0; both trucks take rear 1 (`TRUCK_ROOF_ENDS`): their roof's rear corners stood 9-10 cm proud of the rear posts, 7.5 cm deep |
| `roofEnds.glassBow` | Per end (`rear`, `front`, true), drawn only: that roof end bows in plan with its glass top's whole bow, not only past the default bow (`WINDSHIELD_BOW`, `REAR_GLASS_BOW`), so a roof rolled level onto its glass top meets it. Unset, the coupe's rear crown stands the default 1.5 cm ahead of its glass top, a dark slit along the top edge. The front end also never stands behind the windshield's top row (its z across x, bow and all), set or not: the pane runs in under the roof's lip, no slit ahead of it. A rolled end's bow spans its whole run: each ring moves by the end's bow times its share of the run (`roofEndWeight`, 0 at the run's start), so the roll keeps its slope; moving the end ring alone folded the crown back over its last 2 cm (the pickup's chords fell −6.9, −23.5, −45.0, then −22.7°). A run shorter than 1.5 times its move (`SHORT_RUN_MOVES`: the hatch's 1.9 cm rear run under a 1.5 cm bow) can't share it, since its slope would halve at the centre line and not at the corners (a 13.8° headliner ripple): its whole roll moves, and the move fades out over the next 15 cm of the dome (`ROOF_BOW_FADE`). Drawn parts on or under the roof (rails, glass panel, the posts' roof clamps) read it at the station the move put there (`roofSourceZ`, `drawnRoofTopY`); the cage and the glass read `roofTopY`. `roofEnds` is also a `drawn` twin key (`DrawnTwin`): the wagon's twin rolls its roof's front 10 cm onto the windshield's top with the glass's whole bow, so its flat dome no longer crowns 2.5 cm over the pane's top edge (the cage's roof is unchanged) |
| `boot.outline` | A tailgate's edge: the reference's gate seam as [x, y] on the right side, top to bottom (held past its ends). The gate is lofted to it at each height, with a ring at each of its corners, in both builds; the face's cut takes its widest point. Where it steps in narrower than the cut (the hatch, ±.43 between its tail lamps), a drawn infill panel flush with the gate shuts the tail beside it, a 4 mm seam off the gate's edge (`bootInfill`), so no loft ring points are added. Read it with `tailgateHalf(style, y)`. Absent: the tail panel's half-width less 13.5 cm |

Every drawn body also opens its boot and closes its wells, from the tables it already has (`bootCut`, `wellHumpGeometry`):
- **Boot opening.** Under a deck lid hinged at its front, a hollow (an unpainted inner panel) from the lid's front edge to its rear
  edge, its floor at the rear bumper's seat height. A tailgate, or a roof-hinged lid (hatch, liftgate), opens the rearmost open floor
  (cabin or bed) on through the tail instead. A tailgate, or a lid with `boot.drop`, also takes its share of the rear face: the tail
  panel is cut to the panel's width (1 cm inside its edge) down to its bottom edge, or the floor where that stands higher (a bed).
  Nothing of the body stands in the opening between its edges (`car-variants.test.ts`); the cage's deck stays closed.
- **Open floors and wheel humps.** A drawn open floor (a bed, a cargo floor, a boot; not the engine bay) stays flat over the wheels.
  Where a wheel's liner stands up through one, a hump closes it: from the floor's side wall in to past the liner's inner edge, its top a
  half ellipse 1.5 cm over the liner's arc. The liner is the cage's own wheel housing, so the hump stands where the sim already does.
  A bed with `wheelTub` gets the reference's tall wheel tubs instead, one at each side over each wheel, in the drawn body and the cage;
  no tyre risen to its spring's stop stands through the bed between its walls (`car-variants.test.ts`).

The roof parts are merged into the drawn body after its other parts (the body's skin crushes them with the roof); rails and
panel, and blacked-out pillars, are drawn dark by the paint's `primer` attribute. Exhaust tips and the hitch are merged into the rear bumper
(`withRearFittings`), so they tear off with it; their chrome and black come from the trim material's `fitting` attribute, so
no part adds a draw call. A bumper's lamps (fog lamps, intakes, reflectors: `lamps.shapes.front` and `.rear`) are the last triangles of its own mesh
(`bumper-lamps.ts`), in lamp tones of the same attribute: each vertex is held to the cover face under it (`cover-tie.ts`), so they bend with a dent and tear off
with the bumper; past the small-parts distance and in the shadow pass the draw range leaves them out. The grille and the number plate stay rigid seats, each of
their four corners held by the face it stands over, the cover's or the body's (`fitting-hold.ts`); a plate whose four corners all stand nearest the boot lid (the sedan's, the police car's) hangs on the lid and opens and tears off with it. A grille with all four corners on the nose stays there when its bumper hangs (the hatchback's as far out as its bumper went back, at most 3 mm, `grille.dentedOut`), and leaves only with a torn bumper (`PartSeat.standOn`, on a stand `PoseBlend` draws between steps as it does the bumper; the hang and the torn shape still read it on the bumper); one with a corner on the cover (the sedan's, the police car's) hangs with it. Every style's mirror, grille and tail trim is one variant in the part batch's one styled draw (`SeatDraw`):
a seat draws its own variant and paints its body-colour share from its seat's tint, so styled parts stay at one draw for any fleet.
The lamps are one draw too: each lamp seat carries its look (lit, running, braking, dark, broken) in the seat texture, so a brake
tap or a broken lamp re-colours a seat without rebuilding the draw's geometry. A lamp follows the dent of the skin it shows on: a body lamp the body's, a head's share the hood's, a tail's the boot lid's and a gate's high brake lamp that lid's own. The small ones (markers, the brake lamp) stand on the one facet under them; a head or tail lamp and its share are held to the skin all over the lens (`lamp-hold.ts`): its seat tips and lifts until most of it lies on its skin, and a body lamp's stands on its own spot of it or up to 4 mm out. A dent folds the skin, so the unit bends with it: each vertex keeps its place over the skin face under it as built (`lamp-bend.ts`), on that skin as it is drawn, and a bent unit is copied into its seat's stretch of the draw (`SeatDraw.put`'s `own`) when it was written. They are seated and bent again only where that skin moved; an unbent unit is its style's shared one. No `BatchedMesh`: Firefox lacks WEBGL_multi_draw.

## Interior, engine bay and bare metal

The cabin is shared props, placed per car by its spec (`vehicle/interior.ts` `CarCabin`, geometry in `interior-geometry.ts`):

| Prop (`PART_KIND`) | Seats per car | Placed by |
|---|---|---|
| `interior`: the cabin shell (floor, tunnel and console, dash with binnacle and screen, side trim) | 1 | Mapped from `REF_CABIN` onto the car's cabin box: `belt.x` (sides), the cabin tub's floor, 3 cm under the roof line at the B-pillar (top), `rearBulkhead.z` to `windshield.base` |
| `seatFront` | 2 | `seats.front`, the passenger mirrored |
| `seatRear` | 0 or 1 | `seats.rear`, stretched to the cabin's width |
| `wheel` | 1 | Ahead of the driver's H-point (`WHEEL_AT`), leaned `WHEEL_TILT` |
| `liningL`, `liningR`: door cards | 1 each | Door space; each keeps the first lining's box exactly (a torn door's loose box is sim). Drawn inside every style's door skin (`drawnDoorCard`); the batch draws it as one rigid shape, so its seat leans with the dent the door skin has taken over its footprint and goes in until no skin stands under it (`seatDoorCards`, `rideDoorCard`). The mirror goes with the skin at its foot, the wipers with the windshield under them (`seat-ride.ts`); all four are drawn only, a torn part starts and flies as before |
| `engineBay` | 1 | Mapped from `REF_BAY` onto the trough under the hood; shown while the hood is off or open |
| `crashBar` | 2 | Each bumper's seat; shown while that bumper is off or hanging |
| `ladderFrame`: rails, crossmembers, transfer case, steering box, shock bodies | 0 or 1 | `underbody: true` (the monster): in the class-lift body's space, under the floor (`CarUnderbody`) |
| `axle`: tube, diff, knuckles, shock shafts, trailing links, driveshaft, tie rod | 0 or 2 | `underbody: true`: each pair of drawn wheels' hub midpoint, tilted and spanned to them every sync; hung in the class hub group (`assignClass`); a wheel that left the car leaves its end on its rest hub, raised along the world's up until the tube clears the ground by 8 cm (a wreck lying on that side) |

Every plain prop kind is one `InstancedMesh` for the whole field (`PartBatch`, `PART_PER_CAR`; it and `WheelBatch` send a buffer only when a float in it changed, `buffer-store.ts`): adding a car adds instances, never
draws. At rest the interior costs six draws for the whole field (cabin, both door-card sides, front seats, rear bench, wheel) and the
seated drivers one more; the bay and the crash bars draw only while exposed, the undercarriage (two draws) only while a monster is in
the field. `CarDetail` takes the cabin, seats, wheel and bay at its far distance (by `INTERIOR_MESH`), the door cards and crash bars
with the small parts at mid distance; the undercarriage (`UNDERBODY_SEAT`) is in neither cut, so a far monster's body never floats over its wheels. The undercarriage is drawn only: the cage, hull and contact shapes never
see it; each axle's shock shafts slide into the frame's shock bodies, so the pair telescopes through the suspension's travel.

- **Seat lean:** seats and the seated driver lean `SEAT_RECLINE` back; under a low roof the seat leans further (to
  `SEAT_RECLINE` + 0.35 rad) until the driver's head, hair and cap (`HEAD.r` 0.15 m about its centre) clear the roof line by 5 cm.
- **The driver:** `present/seated-drivers.ts` draws every car's driver seated (one `DummyMesh` for the field, slot = the car's
  index), posed by `seatedPose(style)`: hips on the H-point, back on the seat, hands on the rim's grips, soles on the floor,
  the head nodded level against the lean at the skull's base (0.9 of it), eyes on the road. He
  wears the car's driver look (`RagdollSystem.carDriverLook`, as he is thrown) and hides once `driverOut` is set or the far
  cut takes his seat. Under a crushed roof (`CarCabin.roofSink`, the roof mass's drop past the cabin's pose) he ducks: he leans
  further back about his hips until his head would leave the roof's rear end, then slumps down the rest. In the garage no one
  sits in the car: the standing dummy beside it is the driver. The National Mall's VIP rides with his hips on the passenger
  H-point (`seats.front` mirrored).
- **Headliner:** the drawn roof panel is a thin shell (the cage's stays a closed wedge): its inner face, inset 4 mm from the roof
  skin's cants and crown, is the headliner, a pale lining (`HEADLINER`). It is skinned with the body, so it follows a crushed roof and never stands
  outside it (`shellTwins` pairs each headliner vertex with the skin vertex it is inset from). An end cap (bowed in plan with its
  glass) is a strip from the skin's arc to the three headliner points: the skin points between them are pulled in z onto the
  headliner's chord (the rear's all the way, the front's at most 3.8 mm, so the windshield's top row stays within 5 mm of the roof),
  else the bow's arc over the straight headliner twists the strip's long triangle and tips the cap's normals. The roof loft's quads
  split on their low diagonal once the ends are bowed.
- **Folding seats:** under a sunk roof the seats, the bench and the wheel fold down onto their feet (`CarCabin.foldSeats`), each as far
  as keeps it under the roof as drawn: sunk with the roof's mass, or flattened by a belly (`imprintLow`). A roof that never sank costs nothing.
- **Side glass under a sunk roof:** a tempered pane bursts at 3 cm (`GLASS_TEMPERED`) of its frame's distortion; a side pane also once a load has
  brought the roof's skin 3 cm down past the pane's top edge, sunk or cut flat by a belly's imprint (`paneHeader`, `DeformState.roofPast`): by its
  frame alone a sedan's stood 8-10 cm over a roof another sedan had pressed flat. A pane in a swung or torn door is out of the frame. The rear glass
  goes by its frame alone, though a belly's imprint can leave it over the roof (up to 25 cm on a wagon): it is a panel of the cage, and a stack whose
  rear panes burst this way settled 1-2 cm deeper and three times less repeatably (hatchback column). The laminated windshield cracks and holds.
- **Crush:** the cabin shell squeezes with the roof mass (a load's crush too, `CarCabin.squeezeUnderRoof`), so its dash never stands
  through a crushed roof. The bay rides the engine masses with its front no further out than the front bumper's masses (the
  nose); each crash bar rides its bumper's, turned as they went, its face on the bumper's seat or as far in as keeps it inside the skin before it (`bar-hold.ts`). Neither rides its masses sideways past the wheels'
  inner faces (rest hub less tyre half-width).
- **Door skins:** each door shell is skinned by the body paint's own rule (`DeformRig.bindPoints`: its parent masses and shape
  clusters, the cabin's D1 rule), so a struck door dents with its masses; its hinge pose turns it after. A torn door flies as its
  rest shell (its loose shape is sim).
- **The engine bay:** the drawn body (never the cage) opens a trough under the hood (`bayTub`: from the hood's cowl edge or the
  windshield's foot to inside the nose, floor at 0.28 m, and at least 5 cm of closed deck behind its blend after the cabin tub's, a
  cowl and not a fin), one more `tubs` entry for the drawn loft only. The bay set fills it
  wall to wall, no wider than the front wheels' inner faces, up to the hood's underside (the crash bars too fit between the wheels):
  a dark block and black cover with bare-aluminium heads, intake, plenum and strut
  caps, steel rails and manifolds, black radiator, airbox and battery.
- **Unpainted panels:** `primer` = `INNER_PANEL` (2) draws dark bare steel: the trough's walls and floor and the hood's underside.
  `WELL_PANEL` (3) draws a wheel well flat near-black with no sheen (`bare-metal.ts`): the wheel liners, each well's ceiling inside
  its arch, an arch lip's roll underside and return, and the trough corners an outboard tyre's arch looks onto (the monster's).
  Both are set at build, on the drawn body only (a panel torn and put back gets its rest tone, `PanelRegion.rest`). The drawn
  liners are two-sided (the paint culls back faces), their feet end at the rocker where it stands over the hub, and their outer
  ends follow the body side 5-8 cm past the opening, 1 cm inside it, so no liner shows past the skin. Over a tyre standing outboard
  of the body (the monster's) a half disc closes each well up to its crown, at a bed's wall where one stands over the wheel. No
  texture, no draw.
- **Bare metal:** the paint's `primer` attribute draws procedural riveted steel (`bare-metal.ts`: object-space seams, rivet
  rows, a tint per sheet), so a torn panel's or bumper's under-panel bends with the body and costs no texture or draw. Under a loose or
  torn side panel only triangles dark at every corner are drawn so (`RAISED_ATTRIBUTE`), and the panel's shell covers each of them
  (`scripts/panel-edge.test.mjs`); a bumper's keeps the blend over the triangles beside it. A torn
  bumper bares the painted body it covered (`bumperBare`), a reset paints it again.
- **Paint scratches:** every contact where the painted body slides on something cuts a stroke, through one entry
  (`DeformableCar.scrape`): a car's slide on another (`scrapePair`), its body on the ground, a ramp or a prism's top (`car-air.ts`
  `scrapeWorld`: the most loaded sliding body row, its normal kept whole, so a roof slide marks the roof), and its footprint along a
  wall or prop's side (`prop-contact.ts` `scrapeSide`, over the patch the footprint has in the face, where the wall's sparks fly). A
  slide under 0.5 m/s (`SCRATCH_MIN_SLIP`) or pressing under 0.75 m/s cuts nothing (a rigid face presses as hard as the body closes
  or slides on it, `rigidPress`); the striker's cut (`SCRATCH_CUT`: chrome 1, black plastic 0.4, concrete and stone 1.3, steel 1.2,
  asphalt 1, dirt 0.4, rubber and grass 0) shapes the line. Sparks with no stroke: a popped hub's on the ground (the bare hub, no
  paint; the body beside it cuts once it slides) and a hit with no slide (a head-on's impact burst). Strokes live in the car's list (`vehicle/paint-scrapes.ts`, sim state on
  the wire and in the keyframe), over the heights the two bodies share at the contact (`satCars`'s `patch.low`/`high`): each 0.2 s commit lays its
  stroke level on the next lane across that band (golden-ratio steps, 10 % clear of each end), so a sideswipe's lines lie at many
  heights, a tall car's on a low one's where they really meet. Each stroke is cut to the run of it that lies on drawn paint: the
  style's paint cover (`paintCover`, built once per style from the body, lid and door skins at rest: the `CAR_SPRAY` texels where a
  fragment's rest normal picks that face and its interpolated primer takes scratches, as the shader weighs it), so a slide at window,
  roof-rail or under-sill height burns none of the 32; the arch lips are paint and take them, and so do the bumpers (in the cover from their own skins), but not the exhaust tips, tow hitch and band inlays drawn in a bumper's mesh (its fitting tone, as the shader reads it: they show no marks). The cover also holds each
  painted texel's recess: how far (mm) it lies behind the outermost surface of its face within 0.3 m along and 0.2 m across, which a
  striker meets first (the sim reads only paint or not). Present draws each scratched car's RGBA8 wear mask from that list (`present/paint-scratch.ts` `PaintScratches`, once a
  frame for every drawn car, only when the list's version moves, redrawing only the changed strokes' rects and uploading their rows):
  R is a stroke's severity in a capsule its width wide on the `CAR_SPRAY` box, less where the paint is recessed past the stroke's
  reach (6 mm behind the proud surface at the lightest, 40 mm at the hardest: flares, arch lips, a door's widest bulge and crease
  lines first), G the dent height (next bullet), B and A the spatter (the bullet after it). The paint's `paintWear()`
  (`applyScratch`, the `PAINT_SCRATCH` seam in `bare-metal.ts`; it binds `CAR_SPRAY`'s face mapping itself, since an unsprayed car's
  paint has no other) turns R into thin scratch lines along the slide at fragment resolution (at most one per 6 mm row, set off
  its middle at random, 0.5-1.2 mm wide, in dashes of their own length with frayed ends), swaying together across the slide so a
  zone's edges are wavy and its density comes and goes along it: the higher R, the more rows carry a line and the more of them cut
  through to steel, a few twice-wide, twice-long steel gouges among them; deeper is more lines, never a band. Most lines abrade the
  clear coat and colour to a lighter, whitish streak of the paint; past 0.6 severity paint flakes off to the light primer in
  crisp-edged patches. A light brush is a few whitish hairlines, a hard grind a packed streaky zone with flakes and bright steel.
  Far off (rows under 4 px) only every 2^k-th row keeps its line, at least a pixel wide at full contrast, standing for its rows, so a
  scratched panel reads as a few distinct streaks rather than a faint mean. Only `TAKES_SCRATCH` surfaces show them (the
  painted panels and the bumpers; other trim and bare steel don't). One extra key (`|scratch`) on every car paint, no new variant; `SCRATCH_TIER`
  turns it off at the `off` tier. A car with no strokes and no dents samples a shared 1×1 and hands its mask back to the pool; torn
  lids and doors drawn by the cover batch show no scratches or dents. **Bumpers**, the parts most often bumped, draw the same mask's
  scratches (`paintScratch()`): every bumper trim
  is patched once with the scratch seam (one `|scratch` program for every finish, its scuff in uniforms: painted and satin as the
  body's paint, black plastic whitening grey, chrome bright lines), sampling no wear; a car's first stroke gives each of its bumpers
  a copy of its trim of its own bound to the car's mask (same program, no compile) and its rest frame (`ensureRestFrame`), and a
  look that swaps the trim gets a new copy. A torn bumper flies as the same mesh and keeps its marks. Its inside is drawn by `CoverBatch`, not by the bumper, whose meshes the sim measures.
- **Dent relief:** the wear mask's G is drawn from how far each painted shell's skin (body, hood, trunk, door skins) has moved from
  its rest skin along its rest normal (`sprayNrm`), in or out (a crumpled panel buckles both ways), past `DENT_MIN` (3 cm: a 50
  km/h wall hit's untouched rear settles up to 2.7 cm). The skin is the one before the drawn tyre hold
  (`TyreSkin.unheld`, `DeformableCar.unheldSkin`): the host and a replay hold their drawn body and bonnet over their own tyres, a
  guest's net state does not, so the held skin's G differed by up to 255 round the wheels. That skin is what every viewer already
  has (the host's and replay's sim, a guest's wreck section, the podium's `CarDamage`), so dents need no wire, keyframe or
  `REPLAY`/`NET` bump. `PaintScratches.frame` redraws a crashed or
  load-crushed car's G when its skin's position versions move, at most every `DENT_REBUILD_S` (0.25 s), one car at a time: the
  followed car whenever it is due, else the nearest the camera for how long it has waited. A draw (`DentPicture`, `paint-dents.ts`) reads the skins once, as it begins, and
  a frame gives it `DENT_WORK`, counted in work and not in time: triangles are laid, then faces shown, each whole, so a hard
  crush's dents come face by face over a few frames, never half drawn, and a hit meanwhile is drawn after it. A still
  (`headless-frame.mjs`) takes each draw whole. It lays each triangle with a vertex past `DENT_MIN` on every box face its corners map to that it faces
  (`DENT_FACING`) and, off the roof, lies in the near half of (`DENT_NEAR`: a crushed nose's inner walls are not the tail's paint),
  grown 0.75 texel so neighbours and box edges close, as depth, the sink interpolated across it, max-combined. Each texel that
  moved then takes G from its depth and its bend: `DENT_FLOOR` (0.4) as it nears `DENT_FULL` (8 cm) deep, plus a crease over the
  rest as far as the skin blurred at `CREASE_NEAR` (Gaussian σ 1.5 texels, ~3 cm) sinks below it blurred at `CREASE_FAR` (σ 4,
  ~7 cm), full at `BEND_FULL` (2.5 cm). That is a fold's trough, where the skin bends most: one smooth, broad crease per fold,
  never its crest too, never a crinkle and never a texel step (a 50 km/h nose crush draws at most 8 a face; paint that never
  moved stays 0). The blurs run separably, in buffers pooled once per `PaintScratches`, over the dented rects only, a face's
  edge texels standing in past it. Only the old and new rects' rows upload, and R is untouched. Each
  shell's rest vertices are placed on the mask once a style (`RestPlaces`, 15 floats a vertex, ~0.28 MB a sedan). A repaired
  car (`panelsFollow` false) clears its G the next frame. The paint draws G under the real crush, never instead of it: at every
  tier but `off` a dent dulls the paint and clear coat (`DENT_ROUGHNESS`, `DENT_COAT_ROUGHNESS`, full at `DENT_FLOOR`) and a
  crease's trough takes a near-black grime tint (`DENT_FOLD_TINT`, `DENT_FOLD_DARK`); at `high` and `ultra` (`SCRATCH_TIER` 2)
  the normal and clear coat normal also tilt (screen-space bump, `perturbedNormalGlsl`) into each crease, `DENT_CREASE` (5 cm)
  deep, so the light catches its shoulders. Where G is up it is read again as a cubic B-spline (four bilinear fetches):
  bilinear G kinks at every texel, which the bump draws as blocky steps. No pattern of the shader's own; same program at every
  tier.
- **Small dents and holes** (`vehicle/paint-hits.ts` `PaintHits`, `DeformableCar.dint`): what a blow, a golf ball or a bullet leaves
  in the paint, at most 32 a car, the oldest goes first. Each is a rest point (0.125 mm steps), a radius and a depth, so it goes along with the
  door or the lid it is in and with a crushed skin; the body's shape is untouched and the car no wreck for one. A dent struck again within half its
  radius gets deeper in place, and close holes' bowls add up. Sim state as the strokes are: on the wire, in the keyframe and told as a
  poke (`POKE.dint`), gone after a repair. They are listed in the wear mask's last row (`HIT_ROW`), and the paint reads them there by rest
  distance (`hitsAt`, both renderers): a bowl adds to the dent relief, a hole is dark with a ragged ring of bared metal. No draw more, and no mask for a car with none.
- **A cracked pane** keeps its tint: the crack map's alpha says where a line is, and the line is drawn pale and all but solid over it
  (`CRACKS_OVER`, `glassNodes`). Its star sits where it was struck (`crackSpot`, a byte a pane on the wire): the pane's own texture
  coordinates move (`seatCrack`), since every cracked pane shares one material. A crash's cracks start in its middle.
- **Spatter:** a grounded wheel on loose ground throws its surface's dots onto the car's lower body (`PaintScratches.spatter`, live play
  only): each surface's row in `world/catalog.ts` `SURFACES` names its `spatter` (colour, opacity cap, dots per stamp, cover per dot;
  mud dark and heavy, dirt dusty tan, grass a sparse green-brown speckle, gravel and sand light dust; paved surfaces none). The cars take
  turns, each every 0.25 s throwing as many dots per wheel as its speed (full at 20 m/s) plus its slip fling, on its flank from 0.35 m
  ahead of the wheel to 0.9 m behind it and 5-75 cm up (low ones most), a rear wheel also on the tail; B builds up to the cap, A is the
  last surface's index, drawn in its colour, matte, over the scratches. A repaired car (its stroke list emptied) loses it. Not recorded:
  a replay shows the cars' spatter as it stands, and a clip that loads empty stroke lists clears it.
- **The cage** reads `cageInterior()`, the first interior box byte-for-byte: the drawn kit moves no sim reading.

## References and scale

The reference images are measured at one scale for every car: 0.01426 m per pixel of the lineup side view, anchored at the
reference sedan's bumper-to-bumper length of 4.22 m, so the cars keep the references' relative sizes and the fleet stays the
size the courses are tuned for. Where the references disagree, the front and rear isometric views win, then the side and top
views, then the lineup. Archetype research (real cars of the type) sets ratios and segmentation, not absolute size.

## Adding a car

1. Write `car-styles/<id>.ts`: `dims` and the shape tables.
2. Append the id to `CarStyleId` and `CAR_STYLE_IDS`, and add it to `CAR_STYLES`. A new wire index bumps `NET_VERSION`
   ([`MULTIPLAYER`](MULTIPLAYER.md)).
3. Give it a class (`STYLE_CLASS` in `vehicle-classes.ts`), or a new class row.
4. Pin it: its row in `car-smooth.test.ts`'s draw-call and digest tables; the dims rows pick it up from `CAR_STYLE_IDS`.
   A body that changes the cage or the rig moves the sim: bump `REPLAY_VERSION` with its history entry
   (`src/game/net/reel-codec.ts`).
5. Update the docs the car touches: [`UNIFIED_CONTACT`](UNIFIED_CONTACT.md) (cage), [`DOOR_RIG`](DOOR_RIG.md) (doors, lamps),
   [`PANEL_FLAP`](PANEL_FLAP.md) (panels), [`HANDLING`](HANDLING.md) (class), [`CINEMATIC`](CINEMATIC.md) (look).

## Tracing harness

Two tools share one core (`scripts/trace-core.mjs`, `trace-ref.mjs`, `trace-metrics.mjs`): a style's drawn car (its class's lift
and wheel scale applied, no engine boot) in a bare scene through headless GL, over a reference picture calibrated to metres.
The references live in `.tmp/ModernCarDesign/` at the repo root (git-ignored; `/tmp` does not survive a reboot). Both tools are plain
`node` scripts: `node --disable-warning=ExperimentalWarning scripts/<tool>.mjs ...`.

**`fit-car.mjs`: a speed-up.** It reads the side and top pictures into the style's own fields, builds the car from them, and
nudges the profile stations toward the reference's roof line and plan for a few rounds, all in one process of about 6 s. It
gets a car close fast but misses finer details. Each car agent then aligns the rest by hand on trace-car's overlays (windows,
doors, wheel centres, any silhouette edge) and spot-checks against the bar: side and top IoU ≥ 0.95, per-edge mean ≤ 2 cm,
max ≤ 5 cm, corners and glass included. Output: `.tmp/fit/<style>/fit.ts` (paste over the style file's fields after review),
before/after overlays beside it, and one JSON line with both views' IoU, edge and glass offsets before and after, the
per-corner checklist, `guard` and `notFit` (the fields left to the hand). It never writes a style file.

The fit is guarded: it lays the read fields onto the style as it stands one group at a time (the body with its greenhouse frame,
then the plan, track, glass sill, door, bumpers, underside). It keeps a group only where neither view's IoU nor either side of
the plan gets worse (mean and largest |offset| over the sides, ends and wheel arches trimmed) and something gains. Each group's result is one
`guard` line, so the output is never worse than the style it started from. `dims` overhangs, width and height are then
measured off the built car, as the dims rows hold them.

```sh
R=.tmp/ModernCarDesign/ModernCarDesigns_SideAndTop
node --disable-warning=ExperimentalWarning scripts/fit-car.mjs --style sedan \
  --side $R/silver-sedan/silver-sedan-1.png --side-span 3,299=4.221 --top $R/silver-sedan/silver-sedan-2.png --top-span 3,292
```

- Read: `dims` (wheelbase and wheel radius from the side picture's tyres, which also set z = 0; `track` so each tyre's outer face
  sits 1 cm inside the plan), `profile` (stations where the roof line, plan or glass zone bends; mirrors and handles cut from
  the plan, and the wheel arches too: 1.3 tyre radii either side of each hub, where the flare bulges past the body side, take the
  line between their neighbours, and no station there is ever wider than that line, so the shoulder gets no hump over a wheel;
  the flare is the arch lip's), `roofZ`, `windshield`, `windshieldTop`, `rearGlass`, `belt.y` (the glass sill), `belt.x` (the rail
  4 cm under the shoulder), `underside`, `door.hingeX` (the plan at the hinge), `bumpers.*.seat.z` (lip on the end) and
  `bumpers.*.wrap` (the plan's end corners). Fitted: `profile`. `arch-bulge.test.ts` holds every style to it, fitted or hand-set:
  over each arch's stretch, the drawn half-width at the belt and the shoulder's top stand no more than 1 cm over the lowest body
  either side of them (each on its own run: hood, cabin, boot deck). Within 25 cm of a glass base (the deck's rise to the rear
  glass, the cowl, the sail foot) both are judged instead against the reference: neither may stand more than 1 cm outside the
  picture's plan or side top edge at the same z. Those lines are `src/game/vehicle/car-reference-lines.fixture.json`, one key per style (the police
  answers to the sedan's), written by `fit-car --lines-out <that file>` from the same pictures and spans; rerun it when a
  reference or its span changes.
- Not read: hood, arch, rocker, boot, `rideHeight`, `cabinHw`, `bPillar`, `quarter`, mirrors, the bumper fascia and span, and the
  door's hinge y and z, length and aperture.

**`landing-shots.mjs`: the landing gate's shots.** For side, top, iso and rear-iso, the car alone (`ours`: the real engine in
the garage at the high tier over a white backdrop, through headless-frame), the car over its reference (`overlay`: trace-car) and
the two side by side (`pair`: the reference alone left, ours right), all through one camera spec (`trace-camera.mjs`) on one
canvas, so they line up pixel for pixel and every car is framed the same way:

```sh
node --disable-warning=ExperimentalWarning \
  scripts/landing-shots.mjs --root <tree> --car <style> [--paint]   # writes <tree>/.tmp/shots/landing/<car>-<view>-{ours,overlay,pair}.png
```

- Build side-by-sides only this way: a pair cropped or scaled per half (each to its own bounding box) misregisters. Each pair
  marks the reference's wheels (yellow crosses: the iso picks, the side picture's tyre contacts) and where the engine drew ours
  (magenta rings) on both halves. A wheel more than 5 reference pixels off, or a pair with nothing to register by (an iso with no
  picks, a side picture whose tyres were not found), turns the label red and the exit nonzero. The top view is not registered.

- Each car's `scripts/landing-views/<style>.json` holds its references, its iso crops (cut from the lineups; widen one that
  clips its car) and its iso cameras. Side and top are orthographic, spanned on the reference's bumper tips at the spec length,
  with z = 0 between the reference's tyres. Its `paint` is the reference's body colour (the median of the top picture's brighter
  half), which `--paint` gives both shots (`headless-frame --paint <colour>` or `<style>=<colour>,...`; a livery stays) so the
  overlays compare like for like.
- The isos are AI renders with their own lens, so each is aligned once on its wheels. Pick the visible wheels' hub (outer face)
  and contact points on the crop: `trace-car --style <id> --view iso --landing --grid <png>` draws the crop with a pixel grid.
  Wheels are named `fl`/`fr`/`rl`/`rr`; the front iso shows the car's left (+x) side, the rear iso its right. Store them as
  `wheels`. One side's wheels lie near one plane and leave the view's tilt about the wheel line loose, so also pick one or two
  `landmarks` off that plane, e.g. `{ "name": "front badge", "at": [0, 0.62, 2.08], "pixel": [u, v] }`. `at` is the point's place
  as the style file writes it (metres, before the class lift): a badge on the centre line, a far-side lamp or mirror. Then run
  `--solve`.
- `--solve` fits the camera's pose to the picks, held upright, for fields of view from 12° to 50°. It keeps the one whose
  silhouette fits best, or the entry's `fov` where one is pinned by hand, and stores it. Narrower lenses fit the renders a little
  better but stand the camera past the detail map's fade, so the engine shot would lose its panel lines. Every later shot reuses
  the stored camera, so a wheel the car moves shows as wheel error. Re-solve only when the wheels change.
- The overlay marks the picks yellow and the car's points magenta. The JSON prints `wheels` and `landmarks` (each point's error in
  crop pixels, RMS and largest). The sedan's wheel picks are in: about 2.5 px RMS on both isos.
- `headless-frame.mjs --view side|top|iso|rear-iso --view-camera <spec>` draws that camera on the garage car, and
  `--backdrop <colour>` draws the car alone. Both also work on their own, as does `--detail <rung>` (the distance-detail rung,
  governor off).

**`trace-car.mjs`: one view, measured.** Writes an overlay PNG and prints one JSON line: the silhouette IoU and signed edge
offsets (cm, positive where the car sticks out), the glass's (side: roof rail, sill, A- and C-pillar with their rake), the
side view's named corners (nose, tail, bumper tops and bottoms, sill, arch lips, roof corners), the largest uncovered and
overhanging regions (cm² with their extent), a `checklist` of FAIL/ok lines over all of them, and the drawn car's dimensions.

```sh
node --disable-warning=ExperimentalWarning scripts/trace-car.mjs --style sedan --view side \
  --ref $R/silver-sedan/silver-sedan-1.png --ref-span 3,299=4.221 [--omit doors,bumpers] [--points '[[2.0,0.65],[1.2,0.9]]']
```

- `--view side|top|front|rear` are orthographic and axis-aligned; `iso` / `iso-rear` use the game's lens at `--camera r,pitch,angle`
  and fit the reference to the car (IoU a rough guide). `--ref-crop x,y,w,h` cuts one car out of a lineup.
- `--ref-span x0,x1=m`: the reference's bumper-tip columns (or wheel centres with `--anchor wheels`) and their distance; without
  `=m`, the style's `dims` length (wheelbase). Side spans are the foreground columns × 0.01426 m; a top view takes its side's length.
  The hatchback's pictures are swapped (`-2` is its side, `-1` its top).
- `--omit` hides parts (doors, glass, bumpers, mirrors, hood, trunk, lightbar, wheels, lamps, parts) from the drawing and the fit.
- `--points` overlays a traced edge in the view's axes (side `[z, y]`, top `[z, x]`).
- The PNG: the car orange, outlined magenta; the reference outlined cyan; the car's glass lime, the reference's blue. The
  reference's glass is its dark, grey pixels (an Otsu cut, printed as `refThreshold`); a grey ground shadow on an opaque backdrop
  is left out of its silhouette (`shadowPx`). Full usage is in each script's header.

**`contour-sections.mjs`: surface contour and exterior defects, per region.** It checks the shape only; it is not an airflow tool.
Findings are for the mesh's owner to take or leave, since some edges and overhangs are intended.

How to run it. Add `--png` for one car's shot; `--all` runs the five bodies (police shares the sedan's mesh, monster the pickup's;
name either with `--car`):

```sh
node --disable-warning=ExperimentalWarning \
  scripts/contour-sections.mjs --root <tree> --car <style> [--png <out>]          # JSON lines on stdout
  scripts/contour-sections.mjs --root <tree> --all --sheet <png> [--curves <png>]  # every body
  scripts/contour-sections.mjs --root <tree> --ripples [--car <style>] [--png <out>]  # rest ripples alone, all seven cars
```

How to read it. Each car prints one JSON line with its region scores, `gaps` and `zfight`. After it come zero or more
`{"kind":"suggest", ...}` lines. The sheet shows each car from its rear and front three-quarters, in game shading, with rings on
the left side's findings and the scores under the views:
- Yellow, orange and red rings are shape findings: mild, bad, and the worst in that region.
- Cyan rings are gaps and stand-offs: bigger and bolder when bad.
- Magenta rings are z-fighting.
- Lime rings are rest ripples (`ripples` below), only where the vertex is in view.

Then the raw section curves: blue for glass, dark for trim, and cool to warm by turn elsewhere. Read the region numbers against
the same region on the other cars, not against a fixed bar.

- The surface:
  - For the shape scores: the body, lids, door skins, bumpers, glass and window trim.
  - For the defects, also the style's mirrors, grille, tail trim, wipers and lamp units.
  - Small fittings are skipped everywhere (`smallFittings` in `contour-core.mjs`: exhaust tips, tow hitch).
  - So are the style's intended edges where the roof shape is scored (`intendedEdges`: roof spoiler, roof rails).
- Sections cut the surface with planes at fixed stations. In each plane, a fan of rays keeps the outer contour: raw samples
  every 0.25°, never smoothed. A miss or a jump of over 5 cm splits it. `turn` is the direction change across 4 cm of contour,
  not scored across a seam (glass, body, bumper). 45° is about a 5 cm radius, 25° about 9 cm.
- `roofEdge`: cuts across the roof at 25, 50 and 75 % of `roofZ`, and along it at 0, ±20 % and ±32 % of the body's width.
  - `turnAcross` is the shoulder roll; `turnAlong` the roof's front and rear ends.
  - `ledgeMm` is a step above the side glass: a roof cap overhanging what is under it.
  - `offRoofMm` is the same step under an intended part: a spoiler standing off the roof, a gap you see into.
  - `hoodBaseStepMm` is the widest open seam the lengthwise cuts cross round the hood's rear edge and the windshield base.
  - `shelfMm` is the roof's outset past the side glass top; `crownMm` the crown.
- `aPillar` / `rearPillar`: six horizontal cuts through the side glass. Each measures the body band from the windshield (rear
  glass) to the side glass, on its own side.
  - `widthMm` is the band per height, and `spreadPct` is (max − min) / median.
  - `jumpMm` is the change between neighbouring heights, `leanDeg` the lean, and `turn` the hardest facet.
  - A height reads n/a, counted in `naReasons`, when:
    - `noGlass`: there is no glass edge;
    - `seeThrough`: the cut sees through to the far side (no surface on the near side there; pickup A-pillar top, hatchback D-pillar);
    - `tooWide`: the band is over 0.6 m.
  - A see-through run whose near samples either side are within 3 cm is a hairline crack in the mesh (rays slip between a pillar
    and a pane's edge), not the cut seeing through: the band still reads across it, and `crackedBands` counts the heights it
    happened at (sedan and police A-pillars: 10 of 12, cracks 2-6 mm, 15 mm at the pillar top, between the body and the side
    glass or windshield; they are under `GAP_MIN`, so `gaps` does not list them).
- `bumper` / `lowerLip`: horizontal cuts behind the rear arch, at 35–80 % of the rear bumper's height and at its bottom 4–22 %.
  `turn` is the squarest wrap corner. `projSpreadMm` is how much the outset over the face above changes round the wrap (p5–p95);
  `stepMm` the change between neighbouring cuts.
- `gaps` (`contour-defects.mjs`): each panel's open edges (an edge one triangle uses) that are seen from outside, measured to the
  nearest other panel within 8 cm:
  - `gap` mm where the edge stops short of that surface: an open seam you see into.
  - `stand` mm where it stands off the surface: a glass edge over the body, a bumper lip off the body.
  - Each place gives its `region` and the parts involved.
- `zfight`: triangles of any parts (the same part too) facing within 4° and within 2 mm of one plane, overlapping. Each place
  gives `areaCm2` of overlap and `sepMm`. 2 mm fights at chase range, so a lamp unit or grille set 1–2 mm proud of the body
  shows up here. A lamp's lens, cells and strips stand 2.5 mm over one another for that reason (`LAMP_SHAPE`), and a bumper lamp that lies wholly over a band's inlay (`bandLift`) stands the inlay's 3 mm further out.
- `clips`: a bumper's triangles that cross another part's skin (glass left out; the bumper's own merged fittings and cover are the one part), the interpenetration `zfight` cannot see (it needs a facing within 4°). Each place gives its parts, `lenCm` of crossing line and `seenCm` of it seen from outside (a ray off the line, out along both normals, leaves the car), `bumperInMm` / `skinInMm` how far each side's triangle goes behind the other's plane, `behindCm2` the bumper's part behind the other's skin. A crossing under 30° is a graze: the two skins stay within 2 mm of each other over a strip `2 × 2 mm / sin(angle)` wide (at most 5 cm), which flickers; `grazeCm2` is that strip's area over the seen grazes, `grazeStepMm` the steepest one's height 1 cm off the line, `grazeMinDeg` the shallowest angle. A steeper crossing is a clean join and is listed (`seenCm`, `bandCm2`) but not scored. Places are sorted by `grazeCm2`. `contour-defects.mjs` also exports `hashOf` and `zFighting`, so a posed car (`carPieces(id, "open")`, `"stripped"`: bumpers are gone then) can be measured by building the same triangle soup.
- **Bumper covers.** A drawn bumper is one cover outside the body skin from wheel arch to wheel arch, no part of it under the skin but its rim, which returns straight in to 6 mm below the surface. `bumper-fit.test-util.ts` (`fitCover`) lays the fascia's rows round the car's corner, asks each point for the styled face or 6 mm off the drawn skin and lid, whichever stands further out, relaxes the whole as a sheet so its ribs run in line, and raises any triangle that comes within 4 mm of the skin. That is slow, so it is baked: after a change to a style's profile, arches, lids or bumpers run `node --disable-warning=ExperimentalWarning --import ./scripts/test-setup.mjs scripts/bake-bumper-covers.mjs`, which writes `bumper-covers.ts`; the game only reads those points (`car-bumper-shell.ts`). On a dented car the cover rides the skin round it (`bumper-ride.ts`): each of its points keeps its stand-off from the skin triangle it lay over, and what it hides is drawn sunk under it (below). The wagon's cover alone keeps its fascia's ledge inside the tail, since its contact cage is open there to the cargo floor (`cageTailCut`). A dark opening in a cover is a `band` of its rows (black, on every quality) or, with `detailed`, the style's own `details`, which its trim then draws as the body paint does. `car-bumper-drawn.test.ts` fails while the file is stale, and holds every end to at most 1 cm² of cover under the skin from thirty-six outside views (`fit-read.test-util.ts`).
- **The skin of a dented car under its panels.** A hood, a boot lid or gate, a door and a bumper cover each dent by their own rule, a few mm to a few cm off the body skin under them, so that skin stood out through them. Two things keep it under (drawn only: the sim, the cage and a torn part read none of it).
  - A lid's rim rides the skin it is shut on (`panel-ties.ts` `RimRide`, `skin-sink.ts` `rideRim`): all of it within 3 cm of that skin, fading to the lid's own cage 30 cm in. Lid points far outside their cage are carried on past it, not held at its edge. A torn lid leaves in the cage's own shape, so on the frame it lets go it jumps by up to 9 cm (the hatchback's hood 12).
  - What a shut panel hides is pushed in to 3 mm under the panel's face, or as near as it was built, 4 cm at most (`SkinSink`). Places a door hides, each within 2 cm of the next one, go in as far as each other (`IN_STEP_M`; a chain of them may be wider, 4 cm on the pickup): the corners of its shut line stand 3 mm apart, and asked a few mm unalike the slivers between turned too far and all of that skin came back out. Skin with one corner in view is turned by its sunk corners no further than 59°, or it would show as a slit. The same holds under every part the car binds to that skin (`partsOnSkin`): each bumper's grille or plate, the head and tail lamps, the side markers and a high brake lamp. Skin under a lamp on the body goes in by all its corners, those in view beside the lamp too (1 cm at most for each lamp), each by how much of that skin hangs on it: sent in by the hidden ones alone it went up to four times as deep as it had to, and left a gap beside the lens. The lamp's unit then bends down onto that skin, so no gap is left behind it (`GAP_CM2`, `CORNER_MM`). `skin-parts.test.ts` holds what each style shows before its grille, lamps and plate. A panel that opens or comes off has its skin back that frame, or, while the car's next skin waits its turn, with that skin: until then nothing of the body is written.
  - The order each frame, every step reading only those before it: the skin from the masses, the tyre and bay hold, the lamps on it, the covers laid and their bumpers hung, the sinking, the lamps' units bent on that sunk skin (a tail's 5 mm over it, or its edge went in under the lid) (`DeformableCar.finishSkin`). Whoever reads or writes the body's skin takes the sinking back first (`DeformableCar.raiseSkin`), and before it the blend between two frames if that is on show (`PoseBlend`). The covers and the sinking are found again only when the skin or a panel was really written (`skinSerial`, `panelSerial`): a mesh's version is no sign of it, the blend moves that on every frame it draws (`writtenVersion` leaves those moves out). On a wreck that drives, most of those writes are a tyre's hold lifting one arch: a cover whose own skin stands where it was laid by is left lying (`CarCore.coverLies`), a panel or lamp whose skin, pose and mesh stand as they were read sinks its places as deep as before (`SkinSink.depthsMoved`), and the held shell's normals are drawn round near the lift alone (`HeldRound`). What is left alone so is told to the blend (`writesOf(..).keeps`), which draws its next change from there. The sinking leaves the skin's normals as the dent's own, so what is in view beside a panel is shaded as the dent.
  - Cost by style, timed with nothing else running: 92 to 212 µs a dented car for the whole finish after a new skin (`finishSkin`; about a sixth of it to seat the lamps, 1 µs where the skin under them did not move, as when a tyre lifts an arch), and 23 to 51 µs to bend all four lamps' units on it, 1 to 2 µs on a wreck at rest, nothing on a car with no dent. A new skin of a boot lid costs 3 to 5 µs more, for the tail lamps' shares on it. The tables are made with a style's first car: 240 to 870 ms with all else it builds, a later one 12 to 31.
  - `panels.test.ts` holds every style, hit on a corner, behind or on its flank, to 2 cm² of skin before a shut door (after a hard nose hit and four hits in a row too), and before a shut lid to 2 after a light hit and 10 after a hard one, `car-bumper-drawn.test.ts` the covers. A shut door stays in its opening on a wreck lying over: only one that stands open (`STANDS_OPEN`, 3°), or is leaving the car, is lifted out of the ground (`liftDoor`). The wagon's bumpers hang `level` for its arch corners' sake: rolled, 23 cm² of skin showed at the front one after a light hit and 184 after a hard one. Open: up to 9 cm² before the hatchback's and the wagon's far doors after a flank hit at 26 to 36 km/h, skin with no corner under the door.
- `suggest` lines carry a fix only where it is certain, labelled `"confidence":"high"` with the reading they fix. For now they
  cover z-fighting between one detail (lamp unit, grille, tail trim, wipers, mirror) and one panel:
  - Two surfaces in one place (under 0.05 mm apart): `push out` the detail by `mm` along `along`.
  - Otherwise: `polygonOffset`, the `polygonOffsetFactor` / `polygonOffsetUnits` the detail's `material` needs. Each comes from
    `depth-probe.ts`'s two ladders, run as the race camera sees the place at 5, 20 and 80 m (`ranges`), on a 24-bit depth target
    as the browser's. It is the smallest offset that shows the detail on 95 % of its pixels; factor is in game pixels of slope,
    units in depth steps. It is printed only when every range measured and some range needs an offset.
  - Gaps, stand-offs and turns print no suggestion yet; nothing is printed when unsure.
  - The lines are data for a lane, or later a builder, to take or leave; no builder reads them.
- `ripples` (`contour-ripples.mjs`): the rest-ripple check, on an undeformed car: surface noise a reference does not show. It reads
  each drawn panel (hood, boot, each door, the bumpers, the body, and its roof zone over the side glass top), each skin apart. A
  face is on the outer skin or the inner one (the underside, the cabin side), told once on the shut car by whether a ray along
  its normal leaves the panels. Merged fittings (exhaust tips, hitch) are left out. Three readings per skin, each the worst
  degrees and the number of vertices past the mild level:
  - `rippleDeg` / `rippleN`: a vertex or a neighbour has a gentle fold (3-15°) each way, convex and concave. Smooth and creased
    panels fold one way along a line, so a fold each way side by side is a wave. Folds over 15° are crisp edges and not read.
    Mild 6°, bad 12°.
  - `shadeDeg` / `shadeN`: the drawn normal against the area-weighted normal of the triangles that use the vertex (all of the skin's
    fan there, in the roof zone or not: the zone is cut by triangle height and slices the roof's own vertex fans); a normal the
    surface does not give. Not read at a vertex both skins use (a rim). Mild 10°, bad 20°.
  - `seamDeg` / `seamN`: a position drawn twice whose normals differ by more than the faces there do. On the inner skin a vertex the
    outer skin uses too is not read (the outer faces draw it). Mild 8°, bad 16°.

  `--ripples` prints one `{"kind":"ripples","car","state","panels","worst"}` line per car for `shut` then `open` (posed as the
  showcase's `showPose`), on all seven cars unless `--car` names one; `worst` lists each skin's three worst flags with a world
  point. A pose moves each panel rigidly, so the open readings equal the shut ones; the open car's `--png` / `--sheet` shows
  where they are (the hood's and boot's inner faces under a camera light, and the front three-quarter), with lime rings only
  where the vertex is in view. The default and `--all` runs add the same readings to each car's line as `ripples`. The body's
  skins read hundreds of vertices on every car: its beads, arch lips and window frames fold both ways by design, so read a body
  count against the other cars'; the lids, doors and roof are the panels with a clean outer skin to hold to.

  `src/game/vehicle/rest-ripple.test.ts` holds every lid, door and roof skin of the seven cars under the bad level (12° ripple, 20°
  shade, 16° seam) as built, shut. The readings still past it are listed with their cause; a listed one must stay past it (a fixed
  reading drops off the list), so a regression in an unlisted skin turns the row red.
