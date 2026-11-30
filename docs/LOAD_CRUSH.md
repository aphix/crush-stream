# Load crush: a face yields under the load on it

A body's faces crush under a **load**, not only under an impact: a car dropped on its roof flattens it, and a stack of
cars crushes the bottom roof by the weight above it. `vehicle/stack-crush.test.ts` pins the numbers below (headless,
wagons, flat pad).

## Mechanism

Impact crush comes from impact impulse (`applyImpact`, `feedOverlap`: the SAT pair, the barrier, the press and pistons).
Load crush is how `stepAir`, the rigid flight step, meets a body's five faces (roof, nose, tail, left, right:
`deform/load-crush.ts`): through a **strength law**, the force a face carries at a crush depth `d`, in car weights
`W = m·g`: `W·(y0 + k·d + q·d²)`.

- A contact on a face (the ground, or another car's top: `vehicle/car-surfaces.ts`, a `Ground` that adds every other
  car's top to the world's) may pass at most `strength(face, d) · g · dt` of impulse per slice, shared by every contact
  on that face (the way `SUPPORT` is shared by the four tyres). A contact past it **yields**.
- A yielding face's deepest penetration becomes crush depth `d` (permanent, `crush[face]`); the body points move in by
  `d`, and the masses that follow the face (`faceFollow`: the roof mass for the roof, the bumpers and engine for the
  nose) are baked in by `bakeLoadCrush`, which re-skins the car once (`update`: `loadDirty`). The skin's 0.1 m roof clamp
  lifts when the roof mass is sunk past 7.5 cm, as a squeeze's does.
  The roof mass stands at its roof cage's height and the roof's skin hangs at the roof panel's own place (`RigTables.roofSkin`), so the drawn roof follows
  the crush along its whole length, not about the mass alone (`vehicle/roof-skin.test.ts`).
- A face that has reached its packed depth (`faceMax`) is rigid and lifts the body; a contact the face can carry never
  yields (at rest under 0.5 W a roof does not move).
- A car resting on another car's top presses it back (`CarSurfaces.press`): the lower car takes the upper's reaction as a
  velocity change, so the bottom roof carries every car above it, and a car's yield is judged against **its own** weight
  in the lower car's roof (`mOwner / mSelf`). A car carried this way stays in `stepAir`; the plan SAT leaves it alone because the
  two cages' heights do not overlap at the contact. The weight a car bears onto the car under it is a force: it is kept with the time
  it was borne over (`CarSurfaces.bear`), and the carrier's next slice takes it at that rate (`takeBorne`), the rest waiting for the
  slices after. So a long slice followed by a short one does not hand the carrier more than the weight above it (taken whole, a
  settled 4-stack's second car bobbed at 12-15 mm/s in 1/110 s frames, an 8.75 ms step and a 0.34 ms remainder; now under 2 mm/s),
  and none of it is lost: taken as a rate over the carrier's slice alone, a landing's 8.75 ms slice taken over a 1.98 ms one lost
  77 % of what the landing passed, and a pair landing in free flight lost 4 % of its plan momentum (`vehicle/stack-crush.test.ts`).
- A face's crush grows by `pen / follow` (`FOLLOW`: how far the drawn top follows the face's crush at the contact), so a contact's **dynamic** impulse spends only `FOLLOW` of its crush's work on the face's budget; the weight it bears stays at the law's force. A car set 2 cm over another's roof by its belly rows then crushes that roof as the law gives for a car released that high, within 10 mm at 60, 144 and 240 Hz (`vehicle/stack-roof-law.test.ts`).
- A step runs at 480 Hz (`stepWorld`: up to 8 slices, `CONTACT_HZ`) only while a body in flight touched something last
  slice (`contactHz`); free flight, a body frozen at rest, and every car with no flight cost what they cost otherwise. No
  allocation in `stepAir`, `CarSurfaces` or `bakeLoadCrush`.

One rule for every face; stacks are not special-cased (a stack is `restsOn` plus the roof's law).

### Strength laws, numbers and sources

| face | `y0` (W) | `k` (W/m) | `q` (W/m²) | packed (m) | source |
|---|---|---|---|---|---|
| roof | 0.5 | 15 | 45 | 0.45 | FMVSS 216 (roof strength): 3 W within 127 mm of platen crush. 0.5 + 15·0.127 + 45·0.127² = **3.13 W**. One car's weight settles at **31 mm**, two at 81 mm, three at 122 mm, four at 158 mm (static). 0.45 m: the cabin's height under the roof cage. |
| nose | 15 | 97 | 0 | 0.55 | [`CRUSH_CALIBRATION.md`](CRUSH_CALIBRATION.md): 56 km/h into a wall, 0.37 m stroke, 104 kJ at 860 kg: mean 33 W over the stroke; 15 + 97·0.185 = 33 W. Packed at the rig's front `maxCrush`. |
| tail | 15 | 150 | 0 | 0.38 | same yield; the rig's shorter, stiffer rear stroke (`maxCrush` 0.38 m). |
| flank | 8 | 160 | 0 | 0.30 | the door band, 0.12-0.28 m at 50 km/h ([`CRUSH_CALIBRATION.md`](CRUSH_CALIBRATION.md)). |

FMVSS 216 is a quasi-static *minimum* (a car need only carry 3 W), so one car's weight (1 W) gives modest crush (31 mm)
and the same law under impact gives the numbers below: the work a drop does is `W·(h + d) = ∫F dd`.

## Bars

Stack, wagons, each car falling 2 cm before it first touches the roof below (bottom car first; a turned wagon's front tyres meet that roof 46 mm under its keel) and turned 180° from it, stepped in even steps per frame as the engine's pacer steps (`tickWorld`'s `"even"`), read once no roof's crush moves 1 mm in 0.5 s (about 1 s after the drop; within 8 s or the test fails), then again 5 s on:

| cars | bottom | 2nd | 3rd | top | 5 s on |
|---|---|---|---|---|---|
| 2 | 115 mm | 0 | | | same |
| 3 | 181 mm | 117 mm | 0 | | same |
| 4 | **232 mm** | 186 mm | 150 mm | **0 mm** | roofs 0 mm moved, the base car 1.6 mm off its spot (bar 20 mm), cars sink 0 / 0 / 3.9 / 6.0 mm |

Strictly increasing from the top; the bottom roof under three cars lands in the **0.12-0.26 m** band (FMVSS 216's static
122 mm for 3 W, plus the overshoot of the cars' 2 cm fall). The same 4-stack at 60 / 72 / 90 / 120 / 144 / 180 / 200 / 240 Hz reads
within 4 % + 2 mm (224-232 / 184-188 / 149-153 mm). Set 2 cm over the roof by the keel, the tyres started 26 mm in it and that
overlap was booked as crush the moment the roof first yielded: a 1 µm change of the start then moved the third roof 7 mm.
The stack only has to stand while that ordering is read: the top cars of every non-sedan stack keep a 0.1-0.2 mm, 1-5 mm/s chatter (a rigid belly pair and one tyre spring), so stillness is not asked of it. The sedan's roof sits 0.45 m behind its belly pan, so an aligned stack of them leans once its C-post is the drawn sail; the wagon's long flat roof carries the car above.

### Repeatability of the stack

The defaults' 4-stack of one car type, each drop started 0, 0.5 or 1 mm higher (`stack-column-*.test.ts`, one file a group of types, the groups in `stack-column.test-util.ts`), must read the same roof crush within a bar per type. Worst roof spread (mm) over those three starts and over five (adding 0.25 and 0.75 mm), the bar, and how far the top three cars slid from where they were set down (cm, over the five starts):

| type | 3 starts | 5 starts | bar | slide |
|---|---|---|---|---|
| Sedan | 8.0 | 8.0 | 12 | 3.7-6.6 |
| Muscle | 3.6 | 9.6 | 15 | 2.1-3.2 |
| Truck | 8.3 | 15.3 | 23 | 0.3-0.5 |
| Monster | 7.8 | 20.4 | 31 | 1.3-1.7 |
| Police | 2.4 | 5.9 | 9 | 2.9-3.9 |
| Hatchback | 6.1 | 6.6 | 10 | 3.7-5.0 |
| SUV | 9.8 | 9.8 | 15 | 7.7-10.3 |

Every class takes 1.5 x its five-start spread, rounded up (muscle reads 9.6 mm over five starts against 3.6 over three: a bar from the three would pass only on those starts). Physics asks little of a millimetre of start height (0.6 % more energy in a crush's work, well under 1 mm of roof), so the spreads are the stack's slices, not the law: a landing's tyre springs and belly rows trade the weight over a few slices, and where that ends moves each roof by up to 10 mm (sedan, hatchback, SUV, muscle). Two types read well above that, both open: after the landing the **truck**'s column creeps down at 6-10 cm/s for 0.2 s, and the **monster**'s from 0.7 s on at 2-17 cm/s, with a roof yielding on most frames; then it halts within one frame, and where the halt falls decides the bottom roof (truck 135-150 mm, monster 176-196 mm; their top cars' pitch stays under 1 deg). The **SUV** top car slides 8-10 cm along the roof it landed on in the first half second (the other types under 7 cm).

A car dropped on a face, 60 Hz, crush after settling (mm):

| drop | 0.5 m | 1 m | 2 m |
|---|---|---|---|
| upside-down, roof | 301 | 385 | 450 (packed at 450) |
| nose first (stands on its nose, then falls over onto its roof) | nose 43 | 75 | 128 |
| tail first | tail 38 | 80 | 109 |
| left flank | 99 | 166 | 291 |
| corner (nose + left, pitch 60°, roll 45°) | nose 54 | 84 | 132 |

Opposite faces stay at 0 (nose drop: tail 0; left: right 0).

**Columns** (`scenes/stack-column.test.ts`): 11 sedans, or the fleet's bodies without its monster truck, dropped 0.15 m a
second stay on the axis (< 5 cm, < 3° lean, no car 10 cm off at any time) with the roof sink growing toward the bottom.
What holds a column up, in the shared car-on-car rule:

- **The cages' heights** (`contact/cage-outline.ts` `bandsMeet`, `contact/sat.ts` `satCars`): a car whose body spans heights that overlap
  the car under it by no more than `VERTICAL_CLEAR` is on it, not beside it: the cage's top in the store carries it and the plan SAT does not push it.
  An outline node's band (the ±3-node window's heights) counts only where some column of its own in that window shares more than `VERTICAL_CLEAR`
  with the other car's column where it stands (`bandGrazes`): a wagon's rear shoulder edge read its roof's 1.43 m from 15 cm inboard, and a car
  standing on that roof read it as a side contact (0.75 m at 6 cm into the roof, where the graze-free overlap is 0).
- **`restsOn`** is set by touching a top, pressed or not (`CarSurfaces.touch`).
- **One-sided ground**: a car's ground is a car below it (origin height), never one above.
- **Lifted bodies**: others stand on the drawn roof (the class lift is on the top surface).
- **Tyres** on another car's top grip both ways.

## Limits

- Load crush rides replays and netplay: `crush[]` and `crushBaked` are in `simState`, and in the netplay wreck section (`DeformNetState.crush`,
  `crushBaked`). A car whose face a load crushed past its elastic range (`SPRING_YIELD`, 15 mm: a dent that shallow springs back whole in the
  structure) is `crashed`, whatever presses the face (the ground, a wall, a ramp, another car's belly); a shallower dent (a belly's soft touch
  on a ramp's edge, 1.7 mm) leaves the car uncrashed, and it still rides a keyframe (`CrashRecorder`, `loadCrushed`) and a netplay wreck section,
  which the snapshot's `marked` flag (flags bit 7: a load crush or paint scratches) asks for: a guest draws the dent the host has, and clears it when the host's car reads neither
  crashed nor marked (`net-view.ts`; `net-session.test.ts`). The depth is the face's total, so touches add up to a crash. `crashed` is a car's
  wreck state, not a drawing switch: a car carrying a load crush draws it as a wreck does (`DeformableCar.panelsFollow`: its panels, glass and tyre
  hold follow the dented body, and the cage's panels with them), so the surface a car above stands on is the drawn one from the first mm. Held to
  `crashed` (past 15 mm) the panels stood at rest under a dented roof until it passed, and the roof under a car dropped 2 cm crushed 94.8 mm at
  60 Hz against 93.1 (law 84.4, bar 10 mm: `stack-roof-law.test.ts`, 60 / 144 / 240 Hz read 93.1 / 91.7 / 93.1 mm); the drop table below and the
  flank drops of `tumbled-rest.test.ts` read as before the threshold (13 of its and `wreck-rest.test.ts`'s 241 readings differ, none by more than
  7 mm, mirror heights above all: a mirror's tear timing, which `crashed` does gate). `stack-crush.test.ts` restores a 4-stack from a keyframe: the same roofs, the same 3 s later.
- A wreck (`massActive`) keeps its lattice: it takes no load crush, and a car that load-crushed and is then hit re-fits its
  shape-match rests to the undamaged shape (the roof's vertical cap keeps its sag: `maxLift`). Its faces never yield, under another car
  or against the ground and walls (`CarSurfaces.slot`): a wreck's own face yielding booked a crush its masses never took and left its
  points sinking, so a monster wreck that landed on its roof stood 12.9 cm in a 15° slope (roof "crushed" 0.45 m, not moved), and a muscle
  wreck's flank, its wall push cut to what the face carries, put a cage vertex 9 cm past the derby wall's outer face (`wreck-rest.test.ts`).
- Forces between stacked cars are vertical only: a tilted pair does not pass friction to the car below, and there is no
  rigid-body torque on the carrier. The monster truck carrying four cars or more rolls and the column above it falls (an
  open `todo` in `stack-column.test.ts`).

## The Stack scene

The **Stack** scene (`/`, `scenes/stack-rig.ts`) drops cars one at a time onto a base car: the first after 1 s, then one
every **gap** seconds (sim time), each falling **drop** m before it first meets the stack below it (`dropGap`: its keel over
the highest roof under it, or a tyre over the roof under that tyre, whichever is less: a turned SUV's front tyres reach 45 mm
under its keel, and set by its keel they started 18-39 mm inside the roof), standing over the middle of that roof (`roofSupport`: every style's roof sits behind its belly
pan) and turned 180° from the car below, so the column zigzags about 0.5 m instead of walking off. After the last car's
gap it restarts through the shared clear path (with Loop on). The three
sliders (cars 2–20, drop 0.02–2 m, gap 1–20 s) default to 4 / 0.02 m / 8 s, live in the share URL (`scars` / `sdrop` /
`sgap`) and restart the stack when changed. The panel lists, per car, the load (kN: the mass of the cars standing in the
column above it, each upright, within 0.6 m of the roof's middle of the car under it and one car's height over it; a car off the column reads
"—") and its roof's sink (mm, `ROOF_REST_Y` minus the roof mass's height), both read off the sim's cars. Every car is the
car type picked in the settings (Driving, Car), not the fleet's mix; changing the pick, or entering or leaving the scene,
rebuilds the cars (`followSceneTypes`). Tall stacks of tall bodies (truck, monster) topple; the scene shows what the
physics does.
