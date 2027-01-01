import { FLIGHT } from "../vehicle/car-flight.ts";
import { EPICENTER_FIELDS } from "../deform/epicenter.ts";
import { CAR_STYLE_IDS } from "../vehicle/car-variants.ts";
import { VEHICLE_CLASS_IDS } from "../vehicle/vehicle-classes.ts";
import { CLIP_NO_CAR, CLIP_OUT_CAR, INPUT_BYTES, MAX_HITS, MAX_KNOCKS, MAX_PART_HITS, MAX_PART_STIRS, MAX_POKES, MAX_SLICKS, MAX_SQUAD, MAX_SQUAD_EVENTS, MAX_STIR_SPELLS, MAX_STRIKES, MAX_VIP_EVENTS, MEMORY, simFingerprint, type ClipEjection, type ClipHit, type ClipKnock, type ClipPartHit, type ClipPartStir, type ClipPoke, type ClipSlick, type ClipSquad, type ClipStir, type ClipStrike, type ClipVip, type HighlightClip, type Reel, type ReelCar } from "../match/highlights.ts";
import { LOOSE_BODIES } from "../vehicle/part-state.ts";
import { HIT_PARTS, POKE } from "../vehicle/car-core.ts";
import { blankStrike } from "../scenes/figure-strike.ts";
import { blankEjection } from "../vehicle/ejection.ts";
import { GUARD_DOWN, SQUAD_ALARM, SQUAD_DOWN, SQUAD_SHOT, SQUAD_TARGET, squadStateLength } from "../scenes/lawn-guard.ts";
import { base64Of } from "../kernel/base64.ts";
import { readCourseKey } from "./course-key.ts";
import { WEATHER_CHOICES } from "../world/openworld/weather.ts";
import { deflate, inflate } from "./deflate.ts";
import { makeSnapshot, MAX_NET_CARS, MSG, NET_VERSION, readEjection, readSnapshot, Reader, writeEjection, Writer, type NetLayout } from "./codec.ts";

/**
 * Highlight clips on the wire and in storage (docs/HIGHLIGHTS.md): one byte layout for the `MSG.reel` message and a
 * saved clip. A clip's keyframes are netplay snapshot messages (`writeSnapshot`) of its cars, kept as bytes, so a host,
 * its clients and a saved copy replay the very same numbers. Little-endian.
 */

/**
 * Clip layout version: bump on any change to `writeClip` or to a keyframe's bytes after its snapshot (2: each car's
 * flight block and solver state; 3: that state XORed on the car's previous keyframe's; 4: the solver state's
 * wreck-flight scalars `aloft`, `floorsFresh`, `frameY`, `frameAt`, `frameVy`; 5: the race's driver-look seed after
 * the deform mode; 6: `ejects` and the ejections tail, a thrown driver's step and launch numbers; 7: `simState` carries
 * each face's load crush (a stack's roofs replay crushed as live, docs/LOAD_CRUSH.md); 8: each step's dt as a float32
 * instead of whole microseconds, and the solver state's hit block, `impactLocal`, `impactInward` and `endEbs2`; 9: the
 * solver state as doubles instead of float32 pairs (a keyframe restores a wreck bit for bit) and the clip's `fine` block
 * as the pedals' doubles, NaN where not recorded, instead of one rounding byte each; the pile-ups replay to the bit; 10:
 * the live sim changed under the same bytes: a car meets a solid or knock prop with its whole footprint, not six probes,
 * so a clip recorded against a prop replays another hit; 11: the live sim changed again: the course wall keeps a per-car
 * contact memory, so a car that arrives beyond a wall line from another road stays there, not thrown back across it;
 * 12: no layout change, the live trajectories of cars stacked on each other moved: a car over another's roof is carried
 * by it, not shoved off by the plan SAT, and a tyre on a car grips both ways, so an older clip is refused; 13: a car
 * pair's contact axis is signed by the cars' centres (`satTwoHulls`), so a clip saved under 12 replays its pairs' pushes
 * the other way round; 14: a hard hit on a fixed solid (a course wall, a prop, a ramp's flank) is met as the range's slab
 * is, masses held on its face and the crush spending the hit's stroke, not cancelled and bounced in one step; 15: the
 * solver state's `hubStand` (where each hub stood in the car frame) and the planted anchor that reads it, a
 * live-trajectory change; 16: the solver state's position-correction budget is a net translation (`PushBudget`: one
 * more double), a live-trajectory change of every pile: pair pushes, sphere shifts and wall translations share it, and
 * the plant frees the wheels within 8 m/s of the body; 19: no layout change, the live sim changed: head-on tyres whose
 * hit stroke reaches the wheels, with stroke left, tear off their hubs instead of stopping the pair, so a fast head-on
 * crushes on and an older clip replays another hit; 20: a fixed solid's face meeting only the crush hulls (a palm
 * between the bumpers) is a contact as the slab's is (kept open, crushing and braking), and a wreck's hull allowance at a
 * fixed solid ramps with its closing speed, a live-trajectory change; 21: a re-armed hit's damage base is read in the
 * frame `clampLocal` keeps (`rearmHit`) and a derby car's wear share is 250, so a re-hit crushes and kills differently;
 * 22: derby drivers that pace in one pocket go bold, the first 8 s lift off high-closing rams, and lost wheels take
 * their steering, thrust, brakes and grip with them, all live-trajectory changes; 23: a clip carries the world's step
 * schedule (`shape`), each keyframe the course's wall memory and knocked props, a placed car takes a keyframe, and
 * masses touching keep a car in the clip; 24: a wreck's spin is its masses' momentum, a re-measure is no vertical
 * speed, steering, the plant's wheel seat and the planted write-back turn the masses' velocities with their positions,
 * shape matching hands back the angular momentum it moves, and a slice's pushes, structure step and re-fits share one
 * budget, all live-trajectory changes; the sim scalars drop two doubles; 25: the police pack guard reads the soonest
 * mate ahead first and a parked mate as an obstacle, drops the boost only for a predicted hit, and same-beat stakeouts
 * don't stack, a live-trajectory change of every pursuit; 26: pair contact trades momentum (the COM-gap floor holds
 * only once the struck face's crush is spent, as an inelastic exchange), mass pairs solve mirror-symmetrically, and a
 * flying body lands only with its middle no deeper than its springs, all live-trajectory changes; 27: pedals run on
 * the grid a clip stores (throttle/steer 1/127, brake 1/255), a clip keeps keyframe 0 plus one per placement, every
 * wreck or loose-part car's keyframe carries its parts, cage and sensor state, a clip lists props knocked by cars it
 * leaves out, and a straddled fleet-wedge wall seats an axle on its lower tyre; 28: a racer is waited for at 1.5x its
 * slowest lap, not its best, so a car is no longer DNF'd mid-lap after a shortcut lap; 29: the derby opening caution
 * reads a nose's own speed toward a crossing rival, not the range rate alone, so it lifts for more early charges;
 * 30: a crashed car's reported spin counts the turn its masses made beyond L/I, the planted write-back's kept turn and
 * a driven wreck's steer, so keyframe spin changes; 31: a clip carries the count of cars its cluster hit (`hit`), and
 * an impact counts only at 12.5 m/s closing; 32: the police pack guard reads a braking mate still rolling and leaves a
 * stopped mate the steer already clears, and a racer off the road corridor wakes no stakeout; 33: a wreck's car.angular
 * is L/I plus the driven steer only, the write-back's kept turn a readout, so keyframe spin changes; 34: a wreck's
 * tyres and scraping hubs resist its spin by Coulomb friction and the quiet collapse keeps spin until friction stops it;
 * 35: a wreck in flight lands on a fleet wedge's end only from within 0.1 m of its top, no longer popped onto it;
 * 36: a hunter's drop-in keeps dropMin from the player up to the frame the cop shows; 37: a car whose masses are idle
 * holds no contact clock, so a once-touched intact bystander stays quiet; 38: a car's far-end bumpers ride with the
 * cabin, crumpleWeight 1 only at the struck end; 39: a race reset puts a car at its last on-road spot between the last
 * checkpoint hit and the first owed, and a held reset moves a car there keeping its damage; 40: Survival's course sight
 * models trees and palms as a trunk under a crown, which moves cop drop-ins; 41: a hit square on a door at or above
 * killSpeed throws the driver out of that door's window with the engine running; 42: the sim's distances use the
 * kernel's hypot2/hypot3, not Math.hypot, so every browser computes the same last bits; 43: a clip records the hit
 * speed, the summed cage crush, each scoped hit and which ejections are its own, and a deep slow crush counts as a hit;
 * 44: the ragdoll world runs on Rapier's SIMD wasm build, whose float results differ from the plain build's, so a thrown
 * dummy's and a knocked prop's motion in a replayed clip changes; 45: race walls and solid props are one solid shaped from
 * the drawn pieces, and an open door meets them (shut or torn), so a replayed clip near a wall or prop moves differently;
 * 46: Razor Shelf's inside cut opens on cobble and carries marker cones and a CRUSH sign, so a run through it replays on
 * different ground and props; 47: a race AI car that needs more than full lock to regain its line slows to its class's
 * corner speed and drops boost, so AI cars in a replayed race drive differently; 48: the course's path tangents and the
 * AI's hashed dice use the kernel's engine-independent hypot and sin/cos, so a replayed race starts from different bits;
 * 49: Stage 1 of the one-motion-path physics: every car steps one rigid body on tyre springs solved together, rest is derived,
 * wreck contact is derived in one place, a wreck's shape fit keeps its roll, debris rests and slides on the ground and car tops by
 * one query, so a replayed clip's cars, wrecks and parts move differently; 50: every sine and cosine the sim takes, its own and
 * three's quaternion from Euler angles or an axis and angle, is the kernel's engine-identical one, so a replayed clip starts from
 * different last bits and replays to the same bits in every browser;
 * 51: Stage 2 of the one-motion-path physics: props, race walls, ramps and the press's plates are prisms of one store met by the face a
 * body entered, torn parts and wheels are rigid bodies that topple and slide by their points, a loose part's pose leaves the wire, so a
 * replayed clip's cars near a solid and its debris move differently; 52: the car's cage is baked and fitted by the sim alone, on every step of
 * a crush window, and a wreck's solver state ends with each cluster's skin fit, the cage's flags and its refit history (`CarCage`
 * `stateSize`), and a keyframe's flight block also carries the weight borne on a car and what its wheels touch (`FLIGHT`), so a clip
 * recorded before replays the cars' tops, and what stands on them, otherwise); 53: a circle prism (a palm's trunk, a lamp post) is met by the
 * face the footprint entered only when it crossed it within `ENTRY_WINDOW`, else by the way it is nearest, so a replayed clip's car sliding
 * past a trunk is no longer carried through its own length by the walk back); 54: Stage 4 item 5 (car-car through the kernel): car pairs meet
 * through the one body-contact kernel and every contact of a slice is solved once (no repeated SAT passes, no mass-on-mass sphere pass), so a
 * replayed clip's cars in contact move differently; 55: the pair pass splits its push-out by the kernel's inverse mass and a car's push
 * budget reads its own speed, so a replayed pile's wrecks move differently; 56: Stage 5 class balance (truck grip 41, truck brake 27,
 * monster brake 26), so a replayed truck or monster brakes and corners differently; 57: Stage 5 rear stroke gain 1.08, so a replayed
 * car hit in the tail crushes deeper; 58: a crashed car on its tyres with its pedal held drives instead of sliding, and a police car
 * that stands still 8 s is put away, so a replayed wreck or stalled cop moves differently; 59: a Survival hunter creeping beside a
 * stopped player car is read at its own speed and a drop-in may reuse an in-view wreck, so a replayed Survival pack moves differently; 60: a car
 * standing on another's top within the surface store's reach is not a plan hit, so a replayed stack moves differently; 61: a wedged
 * traffic car backs off, so a replayed city race's traffic moves differently; 62: 60's standing rule is withdrawn, so a replayed
 * stack moves as it did at 59; 63: a wrecked Survival cop stops driving and a cop brakes in time to stop beside a stopped player car;
 * 64: the derby is fought in the new arena (baked rises, prism wall and props), so a replayed derby moves differently; 65: the wreck
 * split (Stage 4 item 6): a wreck's pose is its rigid body's, its keyframe carries whether its cage refits exactly, and its cage keeps
 * the crushed nose and tail lip, so every replayed crash after the first hit moves differently; the derby's jumps and pit stand 0.5 m
 * further in, and a guarded racer is off the gas while it brakes and brakes for any closing past a nudge once inside the contact zone;
 * 66: a body point near a car top is read only when it could reach that top or a solid within the slice, so a replayed pile-up's slices
 * are cut finer at other moments; 67: a wreck's torn parts and popped wheels are stepped once per slice (they were stepped twice, so
 * their debris moved at twice sim time), so a replayed wreck's debris falls and slides at half the rate it did; 68: a crashed car nobody
 * drives rolls on its drive's idle pedals (it rolled with no tyre friction), the wreck gate and the tyre footprint count props, walls and
 * rigs under a point, a car's roof grid follows every refit of its cage (an opened lid or risen roof reaches the tops gate), and a popped
 * wheel launches from a once-per-slice spin; 69: a wreck at rest sleeps (its rigid step skipped until a moving car, an applied pedal, a
 * written velocity or a moved solid wakes it; a keyframe carries its rest timer) and a quiet step takes the 1/120 slice unless a crush
 * window is open, so a replayed pile settles and steps differently; 70: a car taken out of the world leaves no roof behind (a resting
 * loose part was woken by the roof of a car the step's list had dropped); 71: a fleet car's spawn keeps its whole straight path clear of the lamp
 * posts, past the centre to the far side of their ring (`layoutFleet` rejects more bearings, the lone car spawns between two posts and the last-resort
 * ring steps off the post lines), so the spawns of a seed differ; 72: a pair's contact axis lying within 17° of square to its centre
 * line (wrecks interlocked past the outline's reach) is the centre line pointing apart, where it took its sign from a few mm of centre offset
 * (a pile's pairs flipped it every slice and were pushed 6 mm to and fro), so a replayed pile's push-out goes along the centre line;
 * 73: a held reset leaves the parts and wheels already off a car where they lie (it threw them again from the new spot) and a car's net
 * skin inputs follow the state written to it (a second hold crushed the body flat), so a replayed clip's held reset moves its debris and skins differently;
 * 74: the start/finish seam of a looped course is smooth (four-count's start node was banked 8° over unbanked neighbours, the road's
 * edges 1.4 m up and down across the chequers; the builder now refuses a bend there), so a car crossing four-count's line replays on a level road;
 * 75: a torn part leaves with the car's spin (its velocity is the car's plus ω × r about the body's centre of mass, its angular velocity the car's plus the tumble),
 * so a replayed clip's debris torn off a turning car flies and lands elsewhere.
 * 76: a drift held on the gas with the wheel in the deadband holds its body angle (it was caught at the release rate) while the car is yawed past
 * 0.12 rad of slip, and a brake press catches any held drift, so a replayed clip's drifting car released to 0 steer slides on and a braked one is caught.
 * 77: a bumper hung by one corner rests on the road under its free end (it was rolled up to 34° whatever the road, 0.4-0.6 m under it), and a
 * bumper torn off leaves in that pose, so a replayed crash's hanging and torn bumpers start above the road and fly differently.
 * 78: a police car is put on the road, and put away, only out of every racer's sight (100 m or more from each, 200 m or more ahead of it along the road, 40 m
 * or more behind it, each with 20 m to spare) and a cop put on the road stays 12 s unless it is knocked out, stuck or 300 m from every racer, so a replayed race's stakeouts, reinforcements and stand-downs happen elsewhere and later.
 * 79: a police car put on the road already chasing (a reinforcement coming up behind its target) has its sirens on from its first frame, not a patrol beat (0.25 s) later,
 * and the director resets a stalled AI racer `STALL_WINDOW` (8 s) after it last gained `STALL_GAIN` (25 m) of track, not at the end of a fixed grid window (8 to 16 s after a pin), so a replayed race's pinned racers respawn sooner.
 * 80: a clip lists the sleeping wrecks woken in a step by something that moves coming near them (`ClipStir`), and a replay wakes each at that slice: a wreck beside the road
 * that a racer the clip leaves out drove past woke in the record and slept on in the replay, so its settling (millimetres in a step, then a pile's push-out) differed after it. A saved
 * clip's layout gains a count and the stirs after the knocks, so a clip of 79 or before does not decode.
 * 81: a quiet step is 1/90 s, one per 90 Hz frame (it was 1/120 s), and a step in contact is cut to slices of the 1/240 s floor (3 of 1/270 s), so a
 * clip saved at 80 holds steps of another length and a replayed crash lands on other slices (the 1/240 s crush-window steps are as before).
 * 82: the handbrake and a slide's entry fade instead of switching: the handbrake grips over 0.08 s and lets go over 0.12 s (a tap's short window never gets it to full),
 * a slide starts as hard as the inputs are past each gate, the yaw clamp hands over to the slide across drift 0.05-0.15, and the flight block holds the handbrake's grip and the boost's level,
 * so a replayed clip's handbrake flicks and slide starts run differently; and a respawn that falls due while another racing car is bearing down on its spot waits for it (up to 2 s),
 * so a replayed race's respawns land later where a car was closing.
 * 83: a pane a thrown dummy's torso strikes is applied to the car `LAG` (2) dummy-world frames after the frame it was struck in, in every mode (the
 * world runs in a worker on race courses and must answer at a fixed frame; the inline world used to apply it at once), and the dummies' world no
 * longer refits a car's cage (the sim's own fit is what it reads), so a replayed crash's panes shatter, and the contact points they leave, two frames later.
 * 84: a clip lists the sleeping torn parts and popped wheels woken by something that moves coming near them (`ClipPartStir`: runs of slices), and a replay wakes each at those slices:
 * a part beside the road that a racer the clip leaves out drove past stepped and settled in the record and lay still in the replay, so its pose differed after it. A saved clip's
 * layout gains a count and the part stirs after the stirs, so a clip of 83 or before does not decode.
 * 85: a keyframe's flight block carries whether the car's engine runs, and a car whose engine a guard's gunfire killed (the National Mall's
 * White House lawn, `LawnGuard`) is keyed in that step, so a replayed car shot dead stops where it did; and a side street's straight run
 * is stamped into the ground as one segment (a street's end stops at its round cap), so 40 road-edge cells of the National Mall's ground and 16 of Havana's take the other street's surface.
 * 86: a car whose engine a guard's gunfire killed is a wreck like a crash's kill (`DeformableCar.disable`: its masses armed, `crashed`, a dead drivetrain), so it rolls to a stop on dragged wheels
 * and sleeps at rest, where before it kept its speed for as long as the run lasted; its kill is keyed in its step by its own count (`DeformableCar.kills`, not `placements`), and the keyframe's
 * flight block no longer carries whether the engine runs (the wreck's section does), so a clip of 85 does not decode.
 * 87: the sim's inverse trigonometry (headings from `atan2`, a clamped rotation's angle from `acos`, the suspension's `atan`, the spawn layout's `asin`) is the kernel's `detAtan2`/`detAcos`/`detAtan`/`detAsin` in place of the engine's `Math` ones, which
 * differ in the last bit between Chromium and Firefox, so every heading the AI and the contact code read moves in the last bit and a replayed race drifts from a clip of 86 or before.
 * 88: the National Mall's course file gains a rim of 154 `building` blocks round its city (Survival's closed arena; the race meets them too), so a clip recorded on it at 87 has
 * a prop list (and keyframe knocked-prop bits) of another length and a replayed car meets blocks the record never had.
 * 89: a clip lists the guards a car in it ran down (`ClipStrike`: the National Mall's White House lawn), and a replay throws each again as a ragdoll at that step: a guard a car ran
 * down is a thrown figure, not a pose, so a replayed run past the lawn shows it. A saved clip's layout gains a count and the strikes after the part stirs, so a clip of 88 or before does not decode.
 * 90: a quiet step is 1/80 s (it was 1/90 s since 81): a step in contact is three slices of exactly 1/240 s (not three of 1/270 s, which made a crowded race 270 slices a second against
 * 240 at 1/120 s), and a quiet step is one slice up to 13 ms (it was 12), so a replay of a clip of 89 or before steps and slices a crash on other lengths.
 * 91: a clip carries the course's guard squad (`ClipSquad`: the National Mall's White House guards): its state at the clip's start and its decisions (alarm, target, each shot, each guard run
 * down) per step, and a replay steps a squad from them and draws the standing guards, their run out of the doors and their fire (a clip recorded before showed no guard until a strike threw one). A saved
 * clip's layout gains the squad after the strikes, so a clip of 90 or before does not decode.
 * 92: a keyframe carries where each torn part and popped wheel of a car lies and how it moves (a loose block in front of the car's solver state: its pose, velocity, spin, sleep, dents), and a replay puts it back
 * there; it threw every part the car had off before the clip's keyframe off the car afresh at the clip's first step (a car whose hood, doors and bumper lay on the road began the replay with them flying round it).
 * A saved clip's keyframes gain the block, so a clip of 91 or before does not decode. The same version: a clip lists the car the course's VIP rides in (the National Mall's Konami secret) at its start and each change
 * (`ClipVip`, after the squad), and a replay seats him in that car's passenger seat and throws him with its driver as the live race does (a clip recorded before had no VIP in a replay, whatever its race had).
 * 93: a wreck leaves a free-standing solid (a rail, a container, a pad, a prop) round the end its car's centre stands beyond when that is nearer than its car-side face (`ContactBox.openEnds`), so a corner
 * that came in round a rail's end is pushed out a few millimetres, not the rail's whole width: a replayed derby of 92 or before moves its wrecks differently from the first such grind.
 * 94: a wreck at rest lifts its body points in the world's ground (a crushed sill or fender the crush drove down, closing on nothing) out by their depth, at most rest speed a slice, whatever carried them there (it
 * rested 4-19 cm in the road on them), so a replay of a clip of 93 or before rests its wrecks at other heights.
 * 95: a wreck whose engine a side hit cut (`stalledS`: nobody drives it, its tyres are dragged) keeps its own spin when its contact window closes: the rule that zeroed a wreck's spin
 * there held for every wreck with a live drivetrain, so a replayed side-hit wreck turns on, slowing on its dragged wheels, where it ran on straight at its speed with the spin gone;
 * a clip of 94 or before replays such a wreck differently.
 * 96: a rear hit's push on the engine block counts as the drivetrain's travel only within `PACK_QUIET` of the hit's start (it counted at any time while something touched the car), so a car hit
 * from behind and touched later (a wall, a pusher, a ramp's flank) on a bank no longer reads the awakened lattice's set as 21 mm of crush: a replay of a clip of 95 or before reads that car's drivetrain health differently.
 * 97: a mirror of a wreck lying on its side or roof (up below `UPRIGHT_UP_Y`) that its rest box puts into the ground is torn off (`CarParts.mirrorUnderGround`), and lies on the ground as a loose part (it
 * stood 0.2-0.5 m into it, drawn on the door); a replay of a clip of 96 or before keeps that mirror on the car, so its keyframes' parts and the wreck's loose bodies differ from the first such landing.
 * 98: a side hit's fuel cut (`stalledS`) removes the gas and the boost and nothing else: the drive's tyres, brakes, handbrake and lift-off engine braking run through the stall (it ran no drive, its wheels dragged), and the
 * spin exemption of 95 is gone, so a stalled wreck's tyres own its turn as a running car's do; and a crashed car in contact takes the sliding friction of a locked tyre (`CRASH.muSlide` · `FRICTION_G`) as its
 * sideways bite, not the arcade grip, the arcade grip fading back over `CONTACT_WINDOW` after the last contact, for every car: a replay of a clip of 97 or before moves a side-hit car, and any car struck
 * sideways or glancingly, differently from its hit on.
 * 99: the engine's pull is the class's launch pull, then constant power tailing off through every gear (`enginePull`, `ClassStats.launch`/`power`; it was a fixed thrust per gear bucket stepping
 * down at each shift); the road takes it through the driven axles' traction for the class's driveline (`tractionLimit`), the excess spinning the wheels (`drive.spinSpeed`, state in the flight
 * block) and fading their sideways grip; each surface drags by its rolling resistance (`Surface.roll`) and the flat off-road speed cap (`Surface.speed`, `onSurface`) is gone: a replay of a clip of
 * 98 or before drives every car off its recorded line, off the road most of all.
 * 100: a held slide's hands-off hold fades out over a deadband of stick past `DRIVE.driftDeadband` (`held`) instead of switching off at its edge, so a slide steered out of the hold yaws
 * differently from the slice the stick crosses 0.1: a replay of a clip of 99 or before drifts its cars off their recorded line past that crossing.
 * 101: a hands-off slide under the slip gate (`DRIVE.driftHoldSlip`) aims straight in proportion to its angle instead of jumping back to the steered angle (the body bounced off the gate,
 * kicking the yaw rate seven times as a gentle slide unwound), and the AI asks for a target as its share of the class top alone (the terminal divisor over-asked on grass and sand):
 * a replay of a clip of 100 or before unwinds its hands-off slides and drives its AI on soft ground off their recorded lines.
 * 102: a wall's push-out puts a car back along the face no further than it moved along it in the slice (a car turned into a face at rest slid 0.45 m a frame along it); no drive from the
 * tyres while the body is on its side or roof (`FLIPPED_UP_Y`); a racer meeting a car head-on rounds it on the side with more road, not the side nearer its planned lane; the light bar tips
 * about its far mount with the struck side lifting (its cage pose with it): a replay of a clip of 101 or before moves wall-pinned, flipped and head-on cars and struck light bars differently.
 * 103: the race AI plans every stop at the contact guard's 0.72 of the class brake (`BRAKE_SHARE`; the plan counted on 0.5), the guard takes a car ahead to shed the whole class brake (it was the plan's share), easy's `push` / `slipBrake` are retuned, and a racer rounds a stopped, crawling or oncoming car on the side with more road
 * (`blockerAlong < CRAWL`; it was `< 0`): a replay of a clip of 102 or before drives its AI racers' braking, guard, and so their lines and speeds, differently.
 * 104: easy's corner `push` is 0.78–0.86 (it was 0.76–0.84): easy's oval winner runs about 10 % behind hard's, not 13 %. A replay of a clip of 103 or before drives its easy racers' corners differently.
 * 105: the tyres' drive (the yaw and velocity change `applyDrive` gives) fades with how far the surface under the wheels in contact carries the car (`standingBite`: nothing as the surface turns edge-on to the tread, a car on its side or roof, or to a wall that bears no weight, whole once it is within 65° of the wheel's under-axis) where 102 cut it dead below a body up·world-up of 0.35: a replay of a clip of 104 or before drives a car leaning or part-way over (up·world-up 0.35 to 0.42) or banked past 70° differently.
 * 106: the derby arena is rebuilt (a 12 m concrete-and-glass wall where it was 10 m, four bowl ramps at the wall rising 2.5-3.0 m, a 12 x 12 x 2.2 table-top, a pit plateau, the props re-laid, the spawn ring skipping the ramps, every prism reaching 3.36 m below the floor) and a wreck's seat step on its cell
 * keeps its world-vertical part by 1 - sin⁴ of the body's tilt (`followGroup`: whole upright or roof-down, none on the side or nose, where a body axis is the world vertical and the step sank the wreck 4-5 mm a step against the floor, 0.9 to -4.4 m in derby seed 8): a replay of a clip of 105 or before plays on different derby ground and moves a tilted wreck in contact differently.
 * 107: a thrown driver keeps the car's vertical velocity (`v.y = pre.y + THROW_UP`, it was the constant pop; the watch's velocity ring stores y), so a car leaving a ramp or kicker throws its driver along its climb; flat-ground throws are as before. The range's mini games add a forced throw
 * at a ramp's lip (`EjectionWatch.throwDriverNow`), which no other scene reaches: a replay of a clip of 106 or before throws a driver out of a car moving up or down (derby jumps, ramps, slopes) differently.
 * 108: a body coming down onto a solid prism's top (a derby tyre stack, K-rail or container) lands on it: its plan footprint no longer shoves it out of the overlap, its fall stops and it rises by the slice's fall plus the push-out speed (`cameThroughTop`, shared with the points'
 * top entry); it was shoved 0.4-1.3 m sideways the step its lowest point crossed the top: a replay of a clip of 107 or before moves a car or wreck landing on a prism top differently.
 * 109: a wreck on or against a solid prism (a derby tyre stack, K-rail or wall) is no longer pushed out of its whole plan overlap in one slice: the footprint's over and sunk shoves are capped at the wreck's own arrival into the face plus the push-out speed, masses
 * standing within a skin of the top are not held on the face, and a landing stops the wreck's masses' fall with its body's (it was shoved 0.4-1 m in a slice). A wreck lying on its roof takes no world-vertical part from the seat step (it sank into the floor at up to 0.28 m/s):
 * a replay of a clip of 108 or before moves a wreck at a prism or on its roof differently.
 * 110: a step cut to fine slices for contact cuts only the cars in contact: a car with no hit about to land, no crush running, no body contact and no other car within 5.3 m (7.07 m of a sleeping wreck) + 1 m + both cars' travel over the step runs the step as one
 * slice of its whole length (`World.loners`), as a car of a quiet step does, instead of 3 slices at 1/240 s; a clip carries each step's lone cars (`HighlightClip.lone`, after the step schedule) and a replay runs them as recorded: a clip of 109 or before no longer reads.
 * 111: a derby car's wear limit is `DERBY_WRECK_ENERGY / DERBY_WEAR_GAIN` (250 / 1.35 m²/s², so every hit wears 1.35 times what it did): a derby wreck's drivetrain dies sooner and its drive and handling grade with it; race, fleet, survival, range and the
 * sandbox arm no wear limit and are unchanged: a replay of a clip of 110 or before of a derby drives its wrecks' drivetrains out differently.
 * 112: a clip records the epicenter activation it ran with (`HighlightClip.epicenter`: a flag byte, then the knobs' values when it was on) and a replay runs under it; with it on a wreck that has sat quiet past `relockHold` is frozen (its masses ride the car's frame,
 * no solve, no frame re-measure), which moves it within a few millimetres of where the whole solve leaves it: a clip of 111 or before no longer reads (layout).
 * 113: the epicenter activation's knob list gains `thawHold` (seconds a thawed wreck waits before it may freeze again; 0 is the behaviour of 112), an eighth value after `frozenCheck` in a clip that ran with the activation on: a clip of 112 no longer reads.
 * 114: a clip's epicenter byte is the NUMBER of knob values that follow (0: `whole`), not a flag: a knob added later takes the end of the list with its off value as the default, so a clip recorded before it reads that knob as off and replays as it recorded, and adding one needs no new version; a clip of 113 no longer reads (the byte was 1 for any knob count). `feedMin` (metres of crush a frozen car's resting contact may feed in a slice before it thaws; 0 is off, as 113) is the ninth value.
 * 115: a quarter panel a hit has folded takes contacts as soon as the step folds it (`hitPanel` gates on `folding`, the sim's, not on `open`, which the frame's pose set on the first drawn frame after the fold): a car no frame ever drew (a replay re-simulated
 * headless, a hidden tab) now meets a striker's panel contact, and a drawn car meets it from the folding step instead of from the next drawn frame: a clip of 114 or before no longer reads.
 * 116: the police light bar folds about a hinge line along its base across the car (the roof lattice's image of the rest hinge edge, on the edge the struck end's inertia sends it toward; `BAR_FOLD` 0.45 rad times the hinge value, the free edge up at most
 * 7.5 cm) where it turned about one foot along the car with the far end rising up to 0.35 m, so its cage pose, and the contact shape over a struck police car's roof, differ: a clip of 115 or before no longer reads.
 * 117: a wreck's solver state in a keyframe carries the epicenter freeze (nine more doubles: `frozen`, `frozenReady`, `sinceThaw`, the cached centre and inertia), so a clip whose first keyframe finds a wreck frozen replays it frozen,
 * bit for bit, instead of whole (15 m of pose error after a second crash beside it): the solver state is nine numbers longer, and a clip of 116 or before no longer reads.
 * 118: the epicenter freeze keeps a wheel hub that stands more than 0.3 m off its pinned frame place at the freeze slice (`HUB_PIN_MAX`; it was re-derived from its world place, up to 1.5 m off on a spinning driven wreck, and its wheel was drawn there):
 * a clip recorded with the epicenter on replays its frozen wrecks' hubs differently; with it off nothing changes. A clip of 117 or before no longer reads.
 * 119: a circle collider placed at uneven x and z scales is an ellipse of circles inside the drawn shape (the National Mall's WWII basin, 160 x 48 m, was a 160 m circle): a clip recorded on the
 * Mall that met the old circle north or south of the basin (up to 112 m past its drawn edge) replays without that wall. A clip of 118 or before no longer reads.
 * 120: a wreck at rest rises out of ground it is sunk into through the contact solve's own speed bias (a third of `REST_SPEED`) instead of a positional lift of 1.2 mm a
 * slice: a wreck resting on a sunk sill no longer hops at 21 Hz, and rests and sleeps earlier. A clip of 119 or before no longer reads.
 * 121: a pair of cars that no longer closes gets no crush stroke to absorb its overlap (`resolveCarPair`'s give applies only while closing): two cars that stopped 10-21 cm
 * inside each other are pushed out to the outlines' 2.5 cm. A clip of 120 or before no longer reads.
 * 122: a thrown driver's arms swing down and his elbows and knees bend in flight; he grips pads, roads and ramps like cloth on asphalt (0.6), so he slides less there, and
 * rests about 5 m farther on the range sand; the driver's exit pane breaks in the step that throws him, live and in a replay alike. A clip of 121 or before no longer reads.
 * 123: a contact at 1.5 times the EBS a wreck's hit armed at (`HARDER_HIT`) re-arms the hit inside `REARM_QUIET`, so a door graze no longer sizes the nose hit that follows it
 * into a pile; a pair contact wakes its cars only while it closes faster than rest speed, and a sleeping wreck wakes only at rest speed or when stirred. A clip of 122 or before no longer reads.
 * 124: a crushed node springs back min(0.08 m, 0.015 + 10 % of its crush) and in shape mode the set moves the clusters' rest, so dents stay (75-90 % of peak); a head-on pair
 * stops at 0.9 of its stroke (the crossing slice's exchange is split); a frozen wreck resting on a barrier takes no slab exchange and goes quiet; glass cracks or shatters from its
 * frame's distortion (windscreen 5 / 30 mm, tempered 30 mm) and a shattered laminated windscreen stays in the contact cage. A clip of 123 or before no longer reads.
 * 125: a wreck's body seats on its cell's rest plus its earlier hits' damage, so a kept cabin offset no longer walks a tilted wreck into the ground. A clip of 124 or before no longer reads.
 * 126: only a fixed solid's slow face counts as a wreck resting on it; a press plate or piston pushes however slowly it closes. A clip of 125 or before no longer reads.
 * 127: ramp side contact asks the points the rigid step carries (`loadPoints`): a torn-off lid's parked vertices are no longer points and a wreck's belly follows its crushed
 * cage, so a wreck beside a ramp flank takes no phantom side hits. A clip of 126 or before no longer reads.
 * 128: a keyframe's flight block carries where a sleeping wreck fell asleep (`sleepX`, `sleepZ`), so a restored sleeper is stirred in the step the live one was. A clip of 127 or before no longer reads.
 * 129: past the crush window a seat step of 1 mm or more re-bakes the skin and contact cage (fitted exactly), so a side-struck car's body and cage follow its cell back out;
 * a shape-rest rebase no longer resets the drawn cluster maps. A clip of 128 or before no longer reads.
 * 130: a keyframe's loose block carries each torn part's box (middle and half extents), so a restored part flies as the box it tore as, not its shell drawn on the keyframe's
 * skin. A clip of 129 or before no longer reads.
 * 131: a keyframe's flight block carries each drawn wheel's turn and rate (`wheelSpin`, `wheelRate`), so a wheel popped in a replay leaves at the turn the live one did. A clip of
 * 130 or before no longer reads.
 * 132: a gone windscreen no longer opens the roof header in the dummies' world (a lying pane's top-edge nodes stay roof), so a thrown dummy meets the roof the player sees. A clip of
 * 131 or before no longer reads.
 * 133: a crush sets only within `CONTACT_HOLD` of a loading contact, so a wreck's sets no longer ratchet on (set, rest shift, seat) after the face lets go. A clip of 132 or before
 * no longer reads.
 * 134: a wreck meets a wall or solid prop with its masses' face spheres, not only its drawn body, so a wreck closing slowly into a face is held every slice instead of coasting
 * its bumpers 0.2 m into it. A clip of 133 or before no longer reads.
 * 135: a wreck resting on a face (masses on it, no contact within `CONTACT_HOLD`) keeps the face's push on its struck half out of the free shape step's centroid restore, so it
 * springs off the face instead of walking into it. A clip of 134 or before no longer reads.
 * 136: every thrown driver leaves with a slight roll about his line of flight (`EJECT_ROLL` 0.5 rad/s), live and in a replay alike. A clip of 135 or before no longer reads.
 * 137: a just-thrown dummy hits other cars' dummies from its first frame (only a dummy thrown from the same car is ignored for its first 0.35 s), so two drivers thrown at
 * each other in one head-on meet over the cars. A clip of 136 or before no longer reads.
 * 138: a wreck a solid's face shoves out by position while the face's exchange holds nothing (its drawn body round an open end, no mass on the face) stops driving into
 * the face, so it no longer keeps a phantom speed into a monument's corner that a pair contact reads. A clip of 137 or before no longer reads.
 * 139: 138 withdrawn: its rule also stopped cars hitting a monument head-on with almost no crush (a sedan at 55 m/s kept 1 mm against the slab's 0.50 m), so the sim is 137's
 * again. A clip of 138 or before no longer reads.
 * 140: 138's rule again, only where the shove leaves round an open end (the one way `strikeCar` cannot hold); a monument's narrow tip slice a head-on car drives through no
 * longer stops it. A clip of 139 or before no longer reads.
 * 141: a pair push back against a car's full net translation for the slice is granted, not refused by the rounding of a full budget; the sill (skin below the arch top
 * between the axles, beyond the arch plant) follows the cell's clusters, not the nose's, so a frontal crush no longer swings the drawn rocker into the front tyre, and the
 * cage's sill and floor change with it. A clip of 140 or before no longer reads.
 * 142: the skin's fit rest takes each kept set as the clusters' rest does, so a kept dent moves the paint once, through its parent masses: the drawn body and contact cage
 * over a dent no longer over-read it (a 50 km/h frontal's door frames read 22 mm, not 34, so their glass stays whole), and keyframes carry each mass's skin rest. A clip
 * of 141 or before no longer reads.
 * 143: a wreck's hull carries sill-underside samples between the axles where the lattice can bend the sill (24-25 a style), so a wreck rests on its bent sill instead of
 * a straight span drawn 16-20 cm under it. A clip of 142 or before no longer reads.
 * 144: a car put on a spot (respawn, start, held reset) drives from rest: every drive field goes back to as built (steer, throttle, spin, drift, hold...), where before it
 * carried over from the car's last life. A clip of 143 or before no longer reads.
 * 145: a pair's plan SAT places each car's outline nodes through both cars' full poses (it took a level, yaw-only frame), at both ends of the heights where a node's
 * slanted band meets the other body, the deeper counting, and the contact point through the container's full pose, so a pitched car's raised end overhanging its
 * plan is met as deep as it is (a 27° pitched monster's tail read 0.22 m shallow) and a raised tail over a cab is no contact. A clip of 144 or before no longer reads.
 * 146: a pair's crush gives room only from the stroke of the face it presses on, and only while the pair closes faster than `REST_SPEED` (a nose hit's stroke no
 * longer holds off a push on the tail, nor a resting pair's creep its overlap), and a wreck a fixed solid held out in the slice before takes no share of a pair push
 * into that solid (the other car takes it all); a keyframe carries that hold. A clip of 145 or before no longer reads.
 * 147: a wheel arch's skin lets go of its hub as a crush drives it off its plant (held whole at the plant, not at all past 0.15 m of plan travel), in the drawn skin
 * and the cage, so a nose crushed back past the front tyres no longer runs through a planted arch lip. A clip of 146 or before no longer reads.
 * 148: a dummy thrown from a car collides with the dummies thrown from that car in their `GRACE` (a passenger with his driver), as with any other car's: at a
 * real spawn (0.5-1 m apart) the pair reads the same as with the exclusion, and a later dummy now meets an earlier one lying in its way. A clip of 147 or before no longer reads.
 * 149: a fixed solid that shoves a wreck's drawn body out also stops the body's turn sweeping that body's deepest vertex into its face (the rigid plastic
 * impulse at that vertex): the centre's closing, which `strikeCar` reads, misses it, and a wreck turning on the spot had its nose shoved 5 cm out of a tyre stack every slice. A clip of 148 or before no longer reads.
 * 150: the range's sand is ground like any other to a dummy (`GROUND_GRIP`, not a friction of 3 under the Max rule, whose pull at a planted forearm's edge spun the
 * arm 160 rad/s in a step and sank it 5-11 cm), so a range throw lands, slides and rests shorter. A clip of 149 or before no longer reads.
 * 151: a thrown driver leaves with his seat's velocity as the hit began (the car's centre velocity plus its turn rate, eased pitch and roll included, about his
 * point; the watch's last sample before the hit, not the peak-closing one up to 0.35 s earlier), and the 3 m/s push out of the pane follows the car's nose in 3D;
 * the range has a 15 cm lip before the barrier (`RANGE_GROUND`). Every throw anywhere leaves differently. A clip of 150 or before no longer reads.
 * 152: a torn panel's contact keeps its bounce (`RESTITUTION` of the closing on every pass of the solve, which took the first pass's back) and scrapes at the
 * body's `MU_BODY`, not a locked tyre's μ times the tyre grip (a popped wheel keeps the tyre's contact); and it flies in the wind as a flat plate (`blow`: the
 * relative wind's normal force at its centre of pressure, and the uplift on a sheet lying on a surface), so a panel sliding flat at 31 m/s lifts and tumbles
 * within 0.25 s and one meeting a kerb at 15-21 m/s bounces back with a fifth of its speed. A clip of 151 or before no longer reads.
 * 153: a race cop whose pack gave up takes up the nearest racer still racing within 45 m (a still-parked one: a racer passing its spot), never the one its pack
 * gave up on. With none, it is put away only once no player can see it (outside the local camera's view or behind a solid, out of every netplay peer's racer
 * sight; stopped, or clear of every racer's near range plus the margin), where before it stayed until every racer's sight let it go or it was 75 s old and braked
 * to a stop. Every put-away is judged this way, the stall recall's included, and the race's patrol runs on after the finish. A clip of 152 or before no longer reads.
 * 154: a car that leaves a solid's face (a course wall, a prop) no longer keeps the face's last count of its masses on it: each world slice drops the count
 * before its course pass, so the free shape step stops holding the struck half against a face that is gone (a wreck rolling back off a wall rested 7 cm
 * further off, pushed 7 mm a step). Every car that leaves a wall moves differently. A clip of 153 or before no longer reads.
 * 155: a torn part or popped wheel resting on two points (a bumper across two wreck tops) sleeps once it has rested a second under rest speed; on three or
 * more it sleeps at once as before. A keyframe's loose block carries each body's rest time (one number more). A clip of 154 or before no longer reads.
 * 156: a sleeping torn part or popped wheel is stirred only by the roof of a car that moves, as a sleeping wreck is: beside or on a resting wreck it sleeps
 * on, where it had stepped every slice and crept (up to 8 mm a second). Every part that lies near a resting car moves differently. A clip of 155 or before no longer reads.
 * 157: the driver sits on the car's left (`DRIVER_SIDE`, car-local +x; he sat at -x): a driver thrown out of the windshield leaves 0.25 m to +x of the
 * pane's middle, with his seat's turn velocity from there; the VIP rides in, and is thrown from, the -x seat; the derby AI's driver's door is the +x one,
 * and its reverse run-in aims 1.6 m out from a target's nose on either side (2.1 on the driver's). Every windshield throw and every derby car moves
 * differently. A clip of 156 or before no longer reads.
 * 158: a car's roof takes its imprint plane (the top other cars stand on, which the skin flattens to) only from a belly within 5 cm of the roof, above or
 * below; a car set down inside another (placed on its spot, or driven through it) no longer cuts the other's roof, pillars and upper sides to its own ride
 * height. A wreck's hub springs act along its body's up (they acted along the world's), and its hubs stay planted only while it stands on its
 * wheels: a wreck lying over or tumbling carries its hubs where its wheels are drawn (a monster on its side held them 0.4-0.9 m off, its
 * wheels drawn in the ground), and a door jammed open on a wreck lying over stands out of the ground under it. Every crash moves differently.
 * A cop knocked out near a racer is put away only once its body has stopped every way (it was by its plan speed at the slice's start): a race
 * with police puts its cops away at other times. Every car another car is set inside moves differently. A clip of 157 or before no longer reads.
 * 159: the car overhaul (every car to its reference design). Each car's soft-body rig is carried from the platform's onto its own body: its cages,
 * sensors and masses move with its own dims (axles, ends, width, floor, roof; hubs on its wheels), its roof, windscreen, rear-glass, bonnet and boot
 * cages fit its own panels, and every style's cage source follows its new shape (the sedan and police from their reference, wheel arches .405 → .375;
 * the monster and truck at their reference dims, with wheel tubs in the truck's bed; the wagon, coupe, pickup and hatchback reshaped; the muscle's and
 * pickup's bonnets spanning their panel seams). The hatchback and wagon drive as their own classes (hatch, SUV: mass, power, grip, springs, voice); the
 * muscle and truck stand on their true tyres and the truck no longer rides lifted. A tyre's footprint reads the ground at its own radius across its whole
 * drawn tread, and meets a solid's sides (a wall, the slab, a prism's flank) at four hub-height points through the shared crash path, giving over its
 * class's spring travel before the face holds it (a monster whose keel clears the slab stops on its tyres); the slab keeps each car off it by its own
 * box, a car on its side drags that side's tyres, and a wreck pressed into the ground stays awake until it is out. A lifted car (the monster) turns,
 * lands and is thrown about a centre risen by its sprung share of the lift (0.81 of the monster's 0.87 m), and a respawn re-attaches it there; as a
 * wreck its masses ride that centre too, and its fading lift as it lies over moves the centre without moving its momentum; a wreck at rest on a
 * tyre at the end of its springs rests on the stop (it fell onto it every other slice and never slept). Trunk
 * lids, hatches, the SUV liftgate and the pickup's drop gate swing on hinges: a rear crush pops the latch, a slam re-latches it, a hard stop, slam,
 * crush or hit tears it off (a loose lid weighs its car's share), struts raise a lid to its stop and a drop gate falls level on its cables; the
 * hatch's and SUV's rear glass rides its gate. The monster's tailgate drops on a hinge at its foot, as the pickup's does. Door glass ends 1 cm under its B-pillar's front edge; a mirror keeps its style's reach (sedan 0.157 m,
 * 0.25 m behind its hinge; hatchback 0.075, SUV 0.065; it stood at the platform's 0.21) through a reset and every crash pose; a sedan's torn bumper flies as the box of
 * everything it draws, its seam cover included; its seams no longer hook back over the wheel arches' tops, so each torn bumper's box is 6-7 cm shorter;
 * the sedan's door glass meets a thrown driver at its drawn front edge;
 * the sedan's hood ends at z 0.99; the police light bar sits over the B-pillars. A driver thrown out
 * of the windshield leaves from the pane's bowed middle (`userData.centre`, 1 cm further forward), each raked pane's top corners fall onto the roof's
 * dome (`domeFall`, about 2 cm), and the hatchback's windshield reaches its reference's glass top (17 cm further back, 8 cm higher) with its rear glass
 * base and tailgate top at .905, its roof rolling round into its side glass as the coupe's. The sedan's and police's tails end 3.5 cm wider. A car's collision cage keeps the underside it rests on out to its nose and tail lips (read once it is a wreck), so a
 * wreck that loses a front wheel rests on its lip instead of rocking 3-4 cm in the ground, and a car pitched over another meets it as deep as the two
 * cages stand. A thrown driver meets each pane as its glass's own quad, and breaks it only with a blow on its face: a door strike no longer
 * cracks the windshield. A sedan dropped on its roof keeps its rear glass (its fastback frame stands clear of the crushed roof). A wreck
 * struck again re-arms its hit on the slice's hardest contact, whichever touched first, and a graze too soft to arm no longer shuts the
 * window on the face behind it: a derby sedan's 25 km/h side hits wear its drivetrain out in 6 (each counted its graze's 8 of 36, or none).
 * A torn part flies as its drawn shell's own points (the shell point farthest along each of its box's twenty ways), not its box, where its
 * box leaves a corner empty: every torn part but the mirrors and the light bar. A bumper, door, quarter or arch no longer rests on a corner
 * where nothing is drawn (12-73 cm off its shell), and the keyframe carries each loose part's twenty points and its shell flag. A torn grille,
 * tail trim or mirror flies and collides as its style draws it, not as the platform part.
 * The coupe's flanks carry their widest line 5-9 cm under the belt from its tail to its door (its reference's haunch crest), its quarter sill dips
 * behind the door and rises to the window's point, and its roof's rear corner stands 2 cm wider.
 * A solid placed or rewritten where it already stands (a wall, the slab, a ramp or rig synced each step) stirs the wrecks near it only on the step
 * it changes: a wreck at rest beside one sleeps (it was woken every slice for good).
 * A popped wheel flies as a disk of its own tyre's width (the sedan's 0.22 m, the hatchback's 0.17, the monster's 0.364 before its wheel
 * scale), not the platform's 0.24 on every car.
 * A car's nose closing on another car's steep face (a sloped bonnet corner) faster than a crash, read against that car's own motion, is the pair's
 * hit: a head-on no longer arms on one corner at the rigid step's sideways reading (28 km/h each: 0.237 m of even nose crush, was 0.092 on one corner).
 * A pair that packs its noses stops at the packed stroke with the next slice's crush feed counted, not up to that feed past it (200 km/h
 * each: 0.904 of the stroke, was 0.916).
 * A door swings, is struck and is shut by a solid as its style draws it (its own length and inertia about its hinge, not the platform's),
 * a mirror is met at its drawn seat and heights and folds only until its tip clears the striker, a striker above a car's shoulder
 * meets the body only where it stands at those heights, and two cars side by side read each other's own mirror tips; a door's hinge detent
 * holds it against the same car-frame jostle whatever its length.
 * A tyre climbing a steep face pushes its car straight up only while that push lifts its tread off the face (else along the face): a monster
 * no longer leaves a kicker's lip, or a slope on one tyre, at over 100 m/s up, and every car climbs a kicker's last metres differently.
 * A wreck rising out of the ground counts its second of rest while it rises and sleeps once it is out: one sunk a few centimetres sleeps
 * as soon as it would on the road, one sunk deep stays awake until it is out.
 * A car's collision cage carries its bumpers' fascias, each a 12-point panel of its own past the body's budget, and a cruiser's push bar as one
 * box of its own riding its bumper's two masses (tow hitch and exhaust tips stay drawn only), so it meets cars, walls, figures and props at its
 * drawn bumper faces, 3-15 cm past its nose's and tail's sheet metal, until a bumper tears off; a pair's plan test reads a bumper at its own
 * heights, never its body's behind it; the piston rig's faces rest clear of them. A wall holds a cruiser's bumper particles a bar's reach (9 cm)
 * further back than a sedan's, so the bar's box is no deeper in the face than a bumper's is: its front wings crush as a sedan's do.
 * The tallest step a tyre mounts by grip, and how far under a prism's top a tyre still stands on it, is its own drawn radius's share (the
 * sedan's 0.342 m tyre 0.088 m, the monster's 0.614 m 0.158 m), not 0.140 m sized for the platform's tyre on every car; a point that names no
 * tyre keeps the biggest tyre's, and a tyre that landed on a prism's top counts it only within its radius.
 * A tyre rolling into a face it came in by meets it as a wall even within that mount, so a face whose top stands over a moving tyre's hub is never
 * climbed (a monster sliding sideways into the slab trips on its tyres and rolls over it, nobody thrown; off the long jump's crest it flies the slab
 * and keeps its driver in, thrown only when it arrives too slow to clear it), and a tyre climbs what it rolls onto over many slices, rising no
 * faster than its plan speed times its grip (a step no longer sets a car on its top in one slice). A car in the air clears the slab by its lifted
 * body, as a wreck does, and a striker under a lifted body meets its tyres, not a body edge standing over it.
 * A car's point at rest inside a wall, a slab or a prop leaves by the side its car stands on, not the nearest: a tyre that stopped past a thin
 * wall's middle was pushed on through the wall, and the drive pushing the car back out was read as closing on it, so a car pinned to a wall at
 * 0.1 m/s stayed there for seconds (a monster on a slab ends with its front tyres torn off and over it, where it stood on its nose with them in it).
 * A quiet wreck standing on its planted tyres has its hubs' springs critically damped (they were damped a little over a quarter of critical),
 * so a truck on three tyres comes to rest and sleeps instead of rocking on them for as long as it lies; every wreck's hubs settle a
 * centimetre or two off where they stood.
 * A lifted car's (the monster's) crash contact reaches its masses where they stand: a car-car hit's point, read off its lifted body, stood 0.8-0.9 m over
 * its nose masses, so it fed its bumper a thousandth of the crush and its engine none (a monster head-on at 40 m/s crushed 0.61 m and left its engine 0.42
 * healthy, where it crushed 0.84 m and killed it before the overhaul), and its plan contact reads its body's lift as drawn (faded as it lies over; it
 * stood at the whole 0.87 m up its tilted axis). Monster hits crush, kill, throw and push differently; a monster lying over meets cars where it is drawn.
 * A pair whose nose corners meet each other's sloped bonnet is one contact, taken whole by the pair: the rigid step's exchange at those
 * corners is taken back first, so an undriven 60 km/h head-on arms at its own closing (16.66 m/s, its engine blocks 0.165 m back; was
 * 15.70 m/s and 0.118 m).
 * A door a side hit presses onto its crush band's full depth keeps it (it is packed: nothing springs back), where it sprang 4 cm back once the face left.
 * A pair whose stop packs a nose counts that car's engine block travel as the hit's own energy (a re-armed hit's rule), not the geometric peak the
 * stop's slice leaves it (6-12 mm off with the phase): a sedan head-on's block travel now rises with speed through its kill window (56 km/h each:
 * 0.1579 m, was 0.1461 beside 0.1521 at 55.5 and 0.1511 at 56.5).
 * A killed engine block keeps counting its travel through the hit, so it reads the hit's peak rather than the kill slice's sample (a sedan at 55 m/s
 * reads 0.608 m into the slab and every wall, where it read 0.46-0.58 by the slice's phase); a car half over the end of a slab or a wall's hold face is
 * crushed only where the face presses it, not at the corner hanging past the end.
 * The press closes its plates 0.26 m inside the rails' rest in shape deform mode (0.06 m in lattice), where every car class folds its rails
 * past 0.2 m, not stalls at 0.183-0.199 m: a pressed sedan's rails fold 0.244 m, were 0.191.
 * A torn hatchback gate flies as its glass and spoiler only (its D-posts stay on the body); a torn SUV liftgate flies with its D-post shares as
 * closed pieces cut on one shared section and a flange under its slab.
 * A door cage's corners hang on the cabin (its masses and the clusters that hold the cell), not on the tail and axle a side hit's tyres hold back: a side
 * hit no longer shears the far door's frame by 5-6 cm (a 30 km/h side hit read 55 mm, now 18; its glass burst), and a 50 km/h wall hit racks a door's frame 12 mm, not 26.
 * A windscreen's frame hangs on the cabin as a door's does, its base corners with half of the nearest wing's give (the cowl, where the nose meets the
 * cabin) in place of the rails' and engine's: a 35 km/h wall hit racks it 4.3 mm, not 6.5 (the pane cracked), and a 50 km/h one 5.4 mm, not 24.5 (it still cracks).
 * A car's roof keeps a permanent set from a frontal, tail or side hit as the sheet metal around it does (its crush less the elastic part, `SPRING_SHARE`), and
 * stands on it once the contact lets go: it ended wherever the contact window cut the windscreen cluster's pull, 2.4 cm back of its seat after a coupe's
 * 41 km/h wall hit and at its seat after a 42 km/h one (and drifting 0.1 cm a frame past it, 6 cm after 2 s), now 1.9 cm back from 38 to 52 km/h at either window length;
 * the laminated windscreen cracks from 3 mm of its frame's distortion, not 5, which the roof's set moved the walls' under (a 35 km/h wall reads 1.6 mm and a 50 km/h one 4.0, from 4.3 and 5.4).
 * A tyre meets a solid's side at both corners of each edge of its tread and, where an edge's corners read nothing, at samples 0.2 m apart between them: a
 * wall thinner than the tyre is long (the oval's 0.6 m) no longer stands between its corners while the tyre straddles it, so a monster's rear pair that rolled
 * through it at 56 m/s (two wheels still on, 24.9 m/s after the hit) is torn off at it (none left, 10.7 m/s). A point that came in by no face within the
 * entry window leaves by the side its car stands on, as one at rest does, not by the nearest face (a car's tyre deep in a panel it was rebounding from was put out through its far face).
 * A wreck's tyre springs hold its weight at the hubs where its hit has left them in its body (a planted hub keeps its place on the ground while the body is
 * driven back off it, and the body seats on it again over the next second), not at the stock wheel places: a monster's axles were loaded 1.3 % of its weight unevenly 1.2 s after a
 * 20 m/s hit, which the springs took up as a pitch the wreck kept if it fell asleep before it had seated (0.5° nose-off on flat ground, 2.2° on a 10° bank, more with a harder hit), now none (0.0° and 0.1°).
 * A torn part that flies as its shell takes the wind on the broad face it draws (the axis its drawn triangles face most), not its box's shortest axis, which
 * a bumper's wrapped ends and seam cover tie with its height within 2 mm: a sedan's, hatchback's or wagon's front bumper, a monster's rear one and a
 * coupe's front arches met the wind edge-on and lifted where they should brake. The keyframe carries each loose part's plate axis with its flags.
 * A torn part that flies as its shell is supported the same either side of its car's middle plane: the farthest point along a way tied between a
 * bumper's two lower front ends and one slot took one, so a sedan's, hatchback's or wagon's front bumper rested on a lone point and tipped forward end
 * over end at its first slide (73-85° in 0.4 s: 4.658 m where its box slides 4.39), where it now slides flat.
 * A loose point (a torn part's, a popped wheel's) more than a car's roof reach (0.25 m) under its top, inside its drawn plan and over its underside is in
 * that car's flank and is put out along the plan outline's normal, where it passed through any car whose top stood out of its reach (a door cage's 0.9 m
 * shelf): a bumper a car is driven into at 2 m/s is shoved 0.67 m (0.51 m riding the sill top; 0.002 m under the door cages, now 0.82), and one flying at
 * a parked car's door stops at its face, where it ended 1.02 m inside it.
 * A hit's centre follows the pair's patch for its first 15 ms and its snap to the nearest mass has no step at 0.2 m off the centre line: a T-bone's nose
 * no longer crushes 0.38 m or 0.74 m with where in a 1/240 s slice the first touch fell (now within 0.09 m), and a pair's crush spreads over a flat face.
 * A pair's hit armed on its first aslant touch of one corner (10.3 m/s, patch normal 26° off) takes over the face-on contact that follows within 15 ms
 * (13.5 m/s), keeping the crush it has taken: a T-bone's nose crushes 0.42-0.47 m wherever in a slice the touch fell, not 0.34 m (the stroke of the aslant arm).
 * A keyframe carries what a pair's take-over reads (the armed hit's slice, EBS, end, energy and wear): one inside the 15 ms window replays the take-over the live sim made, and a respawn clears it.
 * A pair's first overlap no longer depends on the step it is first read in: a car under a lifted body that stands on its wheels meets it at its own heights
 * (the frame and wheels the cage does not draw), and a patch's height is held within the heights the crushing masses stand at, so a car hit into or by
 * a monster crushes alike a m/s faster, not 0.14 healthier on every third step (a sedan into a monster's tail, 29 -> 30 m/s: striker 0.69 -> 0.80).
 * Each car's nose packs to its own length ahead of its engine block, leaving the platform's 0.30 m of crumple on every body (the sedan's
 * was 0.287, the wagon's 0.318, the monster's 0.255, the hatchback's and pickup's 0.18), so a nose hit reaches the block and kills the
 * engine at the same speed whatever the car.
 * A car's two front doors are cage panels of their own while they hang latched (a sprung or torn door leaves it), so a side striker meets the drawn door's skin, not the sill and belt behind it.
 * A hood's and a trunk lid's heights in the cage reach a lattice step past their triangles (they reached half of one), so the drawn lid's wrapped nose and rolled edge, which stand 1-2 cm past the plain cage lid, have a cage under them: a tyre meets hood up to 5 cm past the lid's true edge.
 * A pair's patch reads every node of the other outline that reads a depth: the plan field's edge stands half a lattice step past the outermost node, beyond the drawn triangles' box that gated them, so a door's nodes
 * at a nose's edge joined the patch at once and moved its centre 2.1 or 11.2 cm in a millimetre of closing (a T-bone's door crushed 0.706 m or 0.753 m by 2 mm of start, now 0.750-0.753 m).
 * A skin point standing more than 0.35 m from its parents' rest centroid turns with its clusters' maps only as far as it would at 0.35 m, the rest of its offset going with the parents alone (a rear pillar 0.75 m over the tail's masses was swung 0.198 m by their 0.1-0.2 rad rolls where the particles moved 0.140: now 0.171), so the cage cut from the crushed skin differs on every crushed car's upper rear and the contacts that read it with it.
 * A hit's spin and friction reach a car's masses only in the share of the exchange's impulse those masses took (the face's impulse cannot reach masses
 * already held on it), and as the moment of that impulse about the car's centre: a resting sedan struck 1 m ahead of its middle with most of its mass already on
 * the face took 556 of the exchange's 1713 N·s and spun 2.14 rad/s, now 0.67; a wreck turning with its drawn vertex closing on a face takes the rigid plastic impulse there
 * (recoil and spin), where its spin went with no momentum taken, and one whose centre leaves the face faster than the turn swings the vertex in takes none (stopped whole, a sedan wrapping a 0.28 m post at 55 m/s exited at 21.3-29.4 m/s by the start's phase, now 21.7-22.7): a sedan hitting a palm's trunk 0.6 m off its middle turns toward it (+0.09 rad, was +0.03).
 * The skin of a windshield's frame (the A-posts and the cowl: over the middle of the bonnet's top and the roof's floor, forward to the glass's front) follows the cell's clusters, as the posts' own skin does, not the nose's: a truck dropped on its roof had its cowl corner 2.6 cm down while the roof it meets went 31 cm, 7.0 cm in the ground, and now 1.6.
 * A bumper hung by one corner keeps its lowest drawn vertex, not the box's floor over the ground at its middle, 4 cm over the ground under that vertex (on a cross slope the end that dropped stood on ground up to 0.2 m lower than at the middle): a truck's front bumper lip stood 5.4 cm in a 15° slope, and a torn bumper leaves in that pose.
 * A pair tilted 30° to 150° against each other (a car on its side beside one on its wheels or on its roof) reads the plan overlap from every node of the cages with its own column, not from the outline's stretched band: a monster rolled 70° with a cop's nose in its roof read 0.253 m shallow (0.021 m against 0.274 m) and a one-level graze of the other's top counted as a contact up to 0.75 m deep, and now reads the cages' overlap to within 0.04 m; pairs tilted less (a car pitched 27° on a tier) or turned over flat read as before.
 * The monster's springs damp at ζ 0.42 (were 0.35; Monster Jam 0.35-0.5): a 0.3 m drop's ride, which swung 115, 34 and 10 mm over three turns, swings 91 and 20 mm over one, and it arrives 0.4 m/s slower at the long jump's barrier. Its wheels come off a hit only from 24 m/s of
 * equivalent barrier speed (a sedan's at 18-20: hub hardware is built for the load its wheel's mass makes).
 * A pair's crush is fed over its overlap patch's width, not from its centre point alone (a mass within the patch's half width of the point, at most the struck car's own bumper half width, presses as near as one at it), and, while the pair still closes faster than a graze and the face the hit struck has stroke left, at its hit's closing speed, not the slice's (which the exchange takes away): a 53 km/h T-bone's bumper corners crush 0.238 and 0.238 m of their 0.25 m stroke by the time the struck car has 90 % of the common speed (were 0.146 and 0.150), its door 0.175 m (was 0.141); a 57 m/s head-on in a pile no longer feeds the cars beside its nose.
 * A car lying flat on its side (the face's normal under 0.25 along its up, within 15°) stands on the tyres it lies on, each holding its share of the whole car (half with two, never the whole of it on one) where it held a quarter and sank to its stroke: a monster dropped on its side stood 24.8 cm in the ground, a sedan 5.0, a truck 3.5, and now they stand 0.4 to 2.2 cm in it or over it. A wreck at rest on the ground (slower than `REST_SPEED`, touching, or asleep) no longer steps its structure once its contact clock has run the contact window if it is asleep or lies on its side or roof (an awake one on its wheels keeps stepping it: riding it from a second cost the derby 11 % of its scored hits; its masses ride the body, where they crept 7 cm/s toward the ground it lay on, and the car's own velocity and spin reach them, a held reset's fresh vectors having been 6 cm/s short): a monster on its flank with its low wheels gone settles 2.5 to 2.9 cm in the ground where it settled 8 to 15, and with one low wheel gone every class is asleep inside 8 s with its cage within 1.0 cm of the ground (a monster rocked for 12 s, 10.7 cm in it). A held reset starts the laid wreck's clock over (it was left at a quiet of 10 s). A wreck's tyre in another wreck's top, which takes no row from it, touches that wreck: a highlight clip that keeps one keeps both (seed 8 of the long replay: a monster's tyre 0.5 m in a sedan wreck's top, 15.8 m off in the replay). A wreck does not fall asleep while a row of it stands more than `SLEEP_SINK` in the ground, at any speed (a monster leaning on a 5° slope, its cage 3.5 cm in, slept mid-topple: it now rolls onto its roof and sleeps out of the ground). A hub that stands off its place returns by 0.3 m a clamp, not across the body in one, once its wreck has been quiet past `PLANT_QUIET` or lies over (up under 0.5), and the step is held out of the clamp's turn undo (a wreck on its roof at 1.4 rad/s walked its hubs 1.6 m off in ten slices): a tipped wreck carried on another's top, and a lying wreck whose suspension drew its hubs toward the ground, crossed it with four hubs 0.6-1.3 m off (derby zips of 6.5 and 6.6 cm of centroid); an upright wreck's crash window clamps as before.
 * The monster's cage has the drawn arch opening, an ellipse crowning at .83 of the round one's height over each hub (collision is what is seen): its side rows between the opening and the floor tuck in 8 cm lower at each wheel.
 * Each bumper's cage holds its drawn bottom corner (the lowest, outermost vertex of its end) through the decimation, and `frame.hullUnder`'s four bumper rows stand on those vertices (the lofted-end bumpers' rows stood 6-17 cm off the drawn lip): a rolled car's bumper corner meets a ramp's flank or a wall at the vertex the sim collides, not 6.5-14.5 cm from it.
 * A car on its tyres stands on its cage's held underside points too, the drawn rocker's lowest points between the belly's rows (a wreck alone did), read as underside rows (no bounce, the lift a belly row has): a sedan dropped across a ramp's lip no longer sits 1.6-2.3 cm in it on its arch's rear foot and tail, and a hatch landing nose-first meets the road with its front lip (4 vertices, 15-17 cm over the tyre plane, 0.7 cm in at touchdown unseen).
 * A wheel arch's plant under the body side's rocker line turns with the cell's clusters, as the rest of the sill does, instead of the nose's: a sedan's front sill vertex (2.5 cm beside the cage's sill sample) stood 7.5 cm lower and 15 cm further in than it after a head-on crush, 3.0-6.7 cm into the ground under a wreck resting on the cage's own points; now none stands 3 cm past them.
 * A ground tyre's cap damper (the tread's own damping) follows a press or release rate no faster than the tread's ring speed, 2 sqrt(G TYRE_SAG) = 0.63 m/s (a tyre on another car's top keeps its whole rate): a 38 m/s landing's release no longer holds the tread down while the frame turns onto the slope (crest muscle 3.11° -> 0.57°, SUV 4.50° -> 4.10°).
 * Every tyre in its springs on the world is pulled down its face by the weight the springs carry, G sin cos a second at any slope (it was each spring's push, which the cap holds under the weight on a steep face and a compression raises over it, and nothing at all where the tread's reach read 0, a face mounted at speed): a coasting sedan's horizontal speed on a 31° face changed by 1.68 m/s in 0.5 s against 2.12, and a 6 m/s car at the corkscrew's mouth climbed 3.6 m on 1.8 m of energy; now a 6 m/s car stops 1.3 m of run up a 31° face. A car on a kicker's arc is no longer dragged back by the spring's centripetal load (sedan lip speed at the 70° pitch 30.2 -> 31.7 m/s).
 * The pull down a face is the plan part of each tyre's real normal load, not a fixed share of the weight: the spring's push over the face normal's up part, along the normal's plan (a body following a face is pushed G n.y² of the weight up, so a coast still reads G sin cos a second; a loaded bank or a crest reads its own load, which the weight share did not: the stunt course's banked right-hander at x 159.8, z 94.3 met its wall at 8.88 s with the weight share, car 4 of field seeds 2 and 7, and now clears it). A face under the climb limit takes none. The AI's rally and stunt hard marks change (all 32).
 * The corkscrew's bank is 0.96 rad (was 1.035) for the new pull: its 14, 22 and 27 m/s cars touch down at about 194°, 380° and 519° of roll (205°, 345°, 535° before), and the 21.6 m/s car stands on its wheels again and drives 58.1 m.
 * The stations follow the pull: the long jump's start hill is 11.4 m long (was 11) and the high jump's 23 m (was 24), so the muscle reaches the long jump's foot at 18.64 m/s (the pull left it 17.84 against its 18) and the monster the high jump's at 34.88 (35.08 against its 35 ceiling).
 * The stations follow the spring-load pull: the long jump's start hill is 11.8 m long (was 11.4) and the high jump's 23.5 m (was 23), so the truck reaches the high jump's foot at 31.05 m/s (30.96 against its 31 bar), the muscle the long jump's at 19.5, and the range's flat throw of the monster, which was 63.0 m (the 60 sign) on the 11.4 m hill, lands at 54.6 m (the 50 sign) as the owner's ruling kept it.
 * The High jump's lip pushes a car on as its centre crosses it (`LIP_LAUNCH_PUSH`, applied once in `LipThrow` before the driver is thrown: a share 0.9 of its velocity on the High jump and 0.14 on Ring Fling, which had none), so the kicker's launch is explicit where the arc used to give it for free, and the ground gives a car no energy, powered or not (below): the sedan reaches the High jump's lip at 16.5 m/s (its bar 26.5) and leaves it at 31.4, the monster 18.7 -> 35.6 (bar 28.5), the SUV 16.2 -> 30.7; Ring Fling's sedan 30.9 -> 35.2, the monster 34.7 -> 39.5 (bar 37.5). The driverless car keeps 0.3 of its speed (was 0.25), `THROW_BOOST` is 0.115 / 1.04 on the High jump (was 0.112 / 1) and 0.37 / 0.6 on Ring Fling (was 0.4 / 0.65): the best runs score 169.0 m (the monster's, crossing the posts' plane at 158.5) and 165.2 (the muscle's), the 80% runs 96.5 m at the least (the 50 bar), and the standard classes' full-throttle Ring Fling runs rest on the 30 cup at 31.3-31.9 m (main: 34.7-35.0, the 40 cup). The climb's floor row reads the speed that meets the lip bar after the push (bar / 1.9 less its 1 m/s); the profile's shallow, steep and cliff cases are re-found for the stronger lip (24°, a 70° pitch and 3 m at 88°) and the sizing's upward cut is 0.7.
 * A rigid tyre pushing straight up a face keeps the plan speed it lifts the body on, a thrust only the engine gives: the kinetic energy (velocity and spin) the rigid tyres' straight-up pushes on the world's ground add in a solve now comes off an unpowered body's plan speed, on any face and for a wreck too (a car's top takes its pushes). A monster coasting onto a 31° or 40° face at 6 or 10 m/s gained 19.5, 47.3, 15.7 and 37.1 J/kg of the 31.7 and 63.7 it came with, now 0.62, 0.07, 0.02 and 0.00 (stiff springs, nothing stored in them); a sedan mounting a 20° face at 10 m/s climbed 12 m on +42.8 J/kg, now +0.15.
 * A rigid tread on the world's ground pushes along the face's normal, not straight up, and the thrust hold above is gone (one mechanism, no powered carve-out: with no straight-up push on the world there is no free lift to take off): the tyre and its springs absorb the closing speed along the normal and the car keeps its speed along the face. The owner's monster boosting at 27.5 m/s into the east ramp's 45° side wedge hopped 20.0 m (the energy rule paid for its lift out of the plan speed); now 7.7 m before the wall (the truck 8.1), the south ramp's side at 20.1 m/s 7.0 (7.2), and no wedge launch of the 24 touches the wall over 16.8 m (the ceiling 19.5), none holds more than 40 J/kg over what its drive gave it. The kicker's 60° arc, Ring Fling's incline and the corkscrew meet the same rule: the powered cars' free lift on them is gone (the High jump's lip pushes it back, above); stunt's hard marks move (9 of 16), the terrain-face flank row's staged speed is 15 m/s (14 reaches 2.64 m of 2.7), the crest row's fast speed 37 m/s, the stunt kicker's wreck site arc 907, and the ramp-crossing toe rows' heading bar is 1.1° (a toe tread meets the face's 0.25 plan share of the normal: 1.00-1.08° at 8 m/s and 45°).
 * A ramp's side meets a wreck's body points (`sideContact`) and shoves the wreck out by no more than its deepest such point is in: the shove counted the whole drawn body's plan depth in the side's box, though only a tail a few cm in the back face of a descent ramp's high end was in it, and a wreck that landed there crept 2 m uphill at 5 cm a frame (the struck car of fleet-ramps at 15 m/s: z 3.9 -> 1.9, now it stays where it landed).
 * The corkscrew's bank is 1.035 rad (was 0.75), so its 14, 22 and 27 m/s cars touch down at about 205°, 345° and 535° of roll (184°, 413°, 619° on the free energy). Stunt's hard marks 1 and 3 change (6c1aa909 -> 480dfde1, 27444265 -> 1bbd006a).
 * A car's roof mass stands at its own roof cage's height (`roofShift.dy`: the sedan's 1.158 → 1.25 m) and where the body's warp puts it, and its drawn roof skin hangs at the roof panel's own place (`RigTables.roofSkin`: the sedan's z -0.37, the wagon's -0.56), so a load's roof crush reaches the drawn roof along its whole length (a sedan under a 0.40 m load: the roof's slowest tenth drops 0.095 → 0.211 m, a wagon's 0.022 → 0.113); the roof mass fades out of the skin's parents under the roof clamp (`ROOF_PARENT_FADE`), and the wagon keeps its roof's rear corners and D-post heads in its cage.
 * A wagon's cage tail follows the drawn boot cut (`cageTailCut`: the loft's cut rings held, the gate a 1 cm sheet with its top ring held), so a rolled wagon with its rear glass gone shows the cargo floor where its cage stood closed at 1.10 m: its deck over the tail read 0.52 m over the drawn one (p95 0.154), now 0.05 m (p95 0.026).
 * The dummies' proxy fit counts a post at a leaf's rim (a rim node standing over the leaf's inside with a neighbour at its height: the rolled wagon's D-post nodes, 1.07-1.09 m over a 0.38 m cargo floor) as a surface of its own, where it was dropped as a stray vertex under the floor's column (rolled wagon deck worst -0.175 → -0.019 m; pickup deck worst up +0.042 → +0.021 m): a dummy no longer sinks 0.88 m into a post's column, and the roof lip's nodes (1.23 m, under their roof leaf's `RIM_DROP`) answer no surface, as every roof's rolled end does.
 * The ejection range's lip stands 20 cm (it was 15): the cars' undersides are their drawn bodies', whose bumpers (the sedan's, coupe's, cruiser's 17-19 cm over the road) a 15 cm kicker no longer meets, so it rocked only their tyres (the sedan's throw 0.24 m/s over the flat's, its driver's first touch of the sand 25.6 m); at 20 cm it meets the nose (1.56 m/s over the flat's, first touch 31.4 m; the coupe 5.8 m, the cruiser 6.7 m, the hatchback 7.0 m further than flat). A range throw leaves differently.
 * A car whose face a load crushed is a wreck only past its elastic range (`SPRING_YIELD`, 15 mm; it was any depth), whatever presses the face (the ground, a wall, a ramp, another car's belly): a car that kisses a ramp's edge by millimetres (the 8 m/s, 15° crossing's 1.7 mm) stays a car, with its drive, its masses and its wreck sections as they were, and its dent rides a keyframe (`CrashRecorder.encodeKey` asks `loadCrushed`) and a netplay wreck section (the flags byte's `dented` bit and each face's depth: `NET_VERSION` 39), so a guest draws the dent the host has and clears it when the host repairs the car. A car carrying a load crush draws and presents it as a wreck does (`DeformableCar.panelsFollow`: its panels, glass and tyre hold, and the cage's panels, follow the dented body), so the surface a car above stands on is the drawn one from the first millimetre: the roof under a car dropped 2 cm crushes 93.1 / 91.7 / 93.1 mm at 60 / 144 / 240 Hz (84.4 by the law; it was 94.0 at 60 Hz) and the flank drops, the drop table and the stack table read as before the threshold, but for a mirror's tear timing (13 of 241 tumbled-rest and wreck-rest readings, at most 7 mm).
 * A finished race's police patrol keeps its clock (`PoliceBrain.update`: the session's clock stands still at the finish, so a cop put on the road in the 12 s before it never came of age, `MIN_LIFE`, and was never put away): such a cop is put away once it has been on the road 12 s of patrol, where it stayed for good (seed 1's oval: 1 of 6 given-up cops still on the course 30 s after the finish).
 * The derby arena's wall stands 20.5 m (its glass twice the old 8.5 m): a monster that cleared the 12 m wall now meets it.
 * A keyframe's solver state carries a wreck's body up as its last structure step took it (`DeformRig.frameUp`, 3 doubles more in `simState`): a wreck that rides its body takes no such step, and a rolled one restored from a keyframe stood upright in the replay, so a touch that woke it clamped it as a planted wreck where the live sim's lying one stood on none (engine-replay seeds 7 and 9: masses 1e-14 m off at the first re-measure, off the live sim after). A clip replays the live sim it recorded, as before.
 * Every car crushes, tears, touches, throws its driver and comes to rest differently. A clip of 158 or before no longer reads.
 * 160: the sentences above from the derby wall on landed after 159 went live; 160 is the first version that carries all of them. A lifted
 * class's doors, mirrors and quarter panels are met at the heights the world draws them (the class's lift taken off the striker's, as the body
 * edge already did): a monster's door, 0.87 m up, was struck by a head at the stock heights under it, and a head at the door's own height passed
 * it. A quarter panel's hit follows the drawn sheet's chord from its hinge to its free end, which leans outboard where the body widens (a wagon's
 * stretched panel, 0.16 m past the old line, was passed through by a ram on its side). A car or dummy whose lowest point falls 10 mm below a
 * rimmed ground's top (the fleet disc, the fleet ramps' pad) off its edge is vaporized at once, where a car fell frozen 2 m and vanished at
 * 20 m: a fleet run that loses a car off the edge plays differently. A clip of 159 or before no longer reads.
 * 161: the sentences below (the derby escape fix, the epicenter activation on by default, the contact guard's reach) went live after 160; 161 is the first version that carries all of them.
 * The wall meets a tilted wreck's drawn body (`faceDepth`: each cage vertex through the car's whole orientation, not its heading's flat axes; the prop footprint `footprint` grown by the body's plan box at that tilt): a monster tumbling down the arena wall off a ramp's side wedge, whose tail stood 0.85-1.0 m in the wall's 1 m while its drawn body read 0.1-0.5 m clear of the face, ends inside; a level car is read as before.
 * A rolling wreck's tread on the ground keeps the body's spin about the vertical through its rigid push (`solveRows`): the push along a bank's normal at the tread's arm turned the stunt bowl's banked wreck 0.1-0.6 rad/s against its steering and it ran off the road at s 340; the drive does not steer a wreck, so its tread's grip holds the heading (a live car's is the drive model's, held at the start of every step). A body point's push keeps its torque.
 * The rigid step's whole-body gate measures a wreck's points about its masses' centre (`stepFree`'s `allClear`), as the point test does: about the car's stock centre it skipped rows the test asks (364 of 611 wreck slices of the staged drops), so a neighbour's roof near a wreck, which a clip's replay does not carry, changed which rows it read (engine-replay seed 2: 0.1 m of pose in 1.6 s).
 * A car that strikes another's top at a crash's closing speed through the rigid step's rows (not the pair SAT) met it (`CarSurfaces.strike`): a clip that keeps the one keeps the other (engine-replay seed 1: a driven car hit a wreck the clip left out, and the replay drove on through it, 42 m off).
 * The epicenter activation is on by default (`EPICENTER.on` 1; a clip carries its own value, so a clip recorded with it off still replays off): a wreck whose quiet time has reached the contact window is frozen, its masses riding the car's frame with no solve and no frame re-measure, until a contact or a move thaws it, in every race, derby and lab the engine starts.
 * A wreck nobody drives (`powered` false) that still moves or flies does not freeze: the freeze waits until it is at rest (a driven one freezes as before). Frozen at 0.35 s in a tumble (a sedan on its flank, 0.5 m/s, w 0.6) a wreck rocked on two contacts and was not asleep at 8 s where whole it sleeps at 2.5 s, and one frozen sliding (a monster missing its left wheels, 0.52 m/s) coasted at that speed for good where whole it stops in 0.3 s.
 * A wreck does not freeze until its frame stands on its cell's seat (`DeformContact.seated`, a micrometre): a side-hit sedan frozen while the body was still following its cell (0.12 m off its seat in the hit, SEAT_SPEED 1 m/s) stood 0.12 m short of where whole mode puts it for good, and a relaunch of it read a drawn door 6 cm off.
 * A planted hub (a quiet upright wreck's tyre, held where it stands in the world) is drawn to within `HUB_PIN_MAX` (0.3 m) of its pin in plan, by at most 1 cm a clamp (`DeformSolve.tetherHub`): a driven side-hit wreck sliding at 1.1 m/s over its planted tyres stood them 0.23-0.37 m off in 0.15 s, and the freeze pinned them back in one slice (0.306 m past the zip bound); a wreck lying on another's top stood them 0.84-1.07 m off. A freeze keeps a hub's pin only past `HUB_PIN_MAX` + 1 cm of that stretch in plan, whatever the hub's height.
 * The contact guard counts a stopped car lying across the way at its true reach (`reachAcross`: the pair's lateral reach grows with the angle between their axes, and its near end counts as ahead) and holds the arc it predicts for the wheel to the yaw rate the tyres give (`GUARD_GRIP_IDX`, `GRIP_YAW_CAP` grip / speed), so a racer brakes for a wreck across a bend that it used to steer past into (race-contact rally x7 hard: a 9.0 m/s hit).
 * 162: the cage no longer refits for the pose of a torn-off or shattered pane (it never read it): a wreck with a door off refits on fewer steps, and the cage's hold on its masses' sub-centimetre drift changes with it. A clip of 161 or before no longer reads.
 * 163: the cage refits for a panel's pose only once its tip (the panel's farthest vertex) has moved 1 cm, as a mass does (it refit on any change of a bit): a wreck's swinging lid or door stands up to 1 cm off the cage between fits and the wreck refits on fewer steps; and a sleeping wreck that something that moves comes near (`stirNear`, a recorded stir) and that is itself at rest keeps the rest it had, and falls asleep again in the slice if it is still at rest (`DeformableCar.stir`); it restarted a second of rest on every stir, so a neighbour tipping about rest speed kept it awake for seconds.
 * The crushed cabin's interior (drawn, and in the cage through a gone pane) moves by its cell mass's travel off its own rest, not off a sedan's 0.55 m: a crashed wagon, pickup or monster had it jump 0.10 m up into the roof.
 * An overlap push (`separateAlong`) leaves a wreck's crumple masses on the contact plane only while its crash window is open: a settled wreck moves whole, so a later shove or graze no longer springs its dent back out (a driven hatch rammed from behind: 19 mm of nose crush lost; flag 8JSS-CGEY).
 * Outside a crash window the skin bakes again once any body mass stands 2 mm off where it last baked it (`DeformState.stepCrush`): a wreck its driver holds on a wall after the hit creeps further in, and its skin and cage now follow the creep step by step where the next thaw drew it in one frame (a hatch 39 mm, a wagon 70 mm).
 * A keyframe's `simState` carries where that bake had each mass (`massPos`, which the 2 mm test reads) and the wreck's kept turn (`keptTurn`, which its yaw rate and so its doors' swing read).
 * A trunk lid hanging unlatched on its stop is a collider for a striker running along the car from behind (`hitLid`: the strap or cables take its closing energy, and past the hinge's `tearJ` the lid leaves with it), where only the tail's crush could tear it: a car-car rear-end into an open lid tears it off at its own energy.
 * A shut trunk lid's latch is sprung by a strike on the tail too: a striker running along the car from behind at the lid's heights marks the car (`noteLidStruck`), and the step's end (`stepBreakage`) springs the latch (the lid swings open on its struts) if the tail's rear bumper masses stand `LID_LATCH_CRUSH_M` (2 cm) forward of their rest, where only the whole bumper cage's compression (`hingeT`) could spring it: a rear-end that dents the tail 2 cm opens the lid, a tap leaves it latched.
 * A door or lid swinging home slower than `LATCH_CATCH_RATE` (0.2 rad/s) rests unlatched instead of latching: a sprung drop gate settling shut at 0.0001 rad/s latched again, and a door or lid that creeps to its frame does not.
 * A held reset rests the wreck's shape clusters on the dent it lays (`rebaseShapeRest`), where the reset's rebuilt rest pulled the dent back out in the contact window it opens (a sedan's bumpers 1.8 mm a frame).
 * Every car crushes, tears, touches, throws its driver and comes to rest differently. A clip of 162 or before no longer reads.
 * 164: a derby car whose driver is thrown out takes no pedals, the player's and a peer's too: it coasts (`COAST`) and the rules count it a wreck (`carRuns`), as a race does; and a derby's harness (`DERBY_HARNESS`, 1.5) raises the bar for a hit that leaves the engine running, so the first hard ram no longer throws a driver (a hit that kills the engine throws at the normal bar). A clip of 163 or before no longer reads.
 * 165: a course's open ground is the surface drawn: each 2 m cell of the terrain is its two triangles (split from the cell's +x, near-z corner to its near-x, +z one), or four 1 m cells of two where the shape needs them (a steep cut face, a crest: the cell's two triangles miss one of its own 1 m nodes by more than the course's `fineMiss`, 0.1 m, or 1.5 cm on the road's crease), where it was a bilinear blend of 1 m nodes, so a car sits on the very ground you see, beside the road's crease too; the road's crease is unchanged. A clip of 164 or before no longer reads.
 * 166: AI drivers plan at about 12 Hz staggered by car (racers, traffic, derby; cops and hunters through the same pedals) and drive every step through human pedals: gas rise 8/s and fall 10/s, brake at 10/s with a band (on 1.5 m/s over the target, held to 0.5 over), the wheel at the pad rate, a boost burst of 0.6 s and rest of 0.4 s, and the contact guard's brake held down at 10/s. Drivers see only what the road leaves in view (nothing past a 60-degree bend; a car off the road's corridor only within 45 m) and act on a car only after a reaction time (0.15 to 0.5 s by skill); they look 1.8 to 3 s of closing speed ahead, capped by what they can see. Racers pass a moving car on the lane it will be in and keep their speed past traffic and cops when the lane change finishes in time (a rival racer is passed at the capped closing speed), pass oncoming traffic with a quick lane change and no braking, skip a side where traffic, a cop or a wreck holds the lane (rival racers do not hold a lane against each other), and with both sides held follow the car and wait for a gap. Racers steer round stopped and dead cops, dead cars and wrecks at speed (the contact guard and the wreck pass never brake for them unless every lane is held); a racer pushing nose to nose at under 2 m/s with a side free backs off a second and goes round. The contact guard keeps its steer side on a contact within 0.1 m of its path's centre while it brakes. Traffic pulls to its own kerb, without stopping, for a racer head-on or coming up behind. A clip of 165 or before no longer reads.
 * 167: one wheel-loss law under any crush: a deep crush (both ends struck, a face inboard of the wheel centres) no longer keeps its wheels on: a face still shoves the hubs it meets, and a hub carried a stock tyre's diameter off its seat (by a face's shove, or with the yielding cage) comes off; a face meets a lifted class's drawn tyre (the monster's, 1.73 times the stock one), not the stock tyre under it. The press, a car sandwich and a wall take wheels by the same rules. A clip of 166 or before no longer reads.
 * 168: a torn part or popped wheel meets its own car's hull as it meets any other car's (`LooseShape.seatFor`, `SEAT_S` 1 s: it sits at its seat, in or at the hull and meeting nothing of that car's, until a step finds none of its points in the hull or the second runs out; a body at its seat does not sleep), and a part still in the hull when its seat runs out is eased out at the solver's push-out speed (`PUSH_SPEED`, 1 m/s) where it was put out whole in a step (a door torn at rest sat 0.41 m inside its side). A popped wheel's contact bounces at `RESTITUTION` as a torn panel's does. A wheel rolled back into its own flank at 6 m/s passed 0.20 m into it and now backs out at 1.06 m/s; a wheel that hit a car's side or a wall stopped dead and now comes off it. A keyframe's loose block carries each body's `seatFor` (one number more each). No snapshot or part-net layout changed (`NET_VERSION` stays). A clip of 167 or before no longer reads.
 * 169: a car struck at both ends by other cars (a sandwich) is squeezed as it is in the press: the pair contact reports each car's struck end (`noteContactEnd`: a contact whose normal runs within 0.7 of the car's length, closing over `ARM_CLOSING`), so both ends crumple within `END_WINDOW` and a face inboard of the wheel centres lets the cage yield; a flank is no end. A squeezed car's cabin folds in its own frame (down to heights above the ground under it, toward the car's middle in the masses' body frame), not toward the world origin. A clip of 168 or before no longer reads.
 * 170: the attached two-point bumper cover turns with its two corners (by the corners' gap over its own width) and squashes by the more-pushed corner (it read the left one alone), so a corner hit draws the cover following its struck corner, and a cover torn off after a corner hit starts from that pose and box. A clip of 169 or before no longer reads.
 * 171: a torn part or popped wheel leaves where its seat was, at its seat's velocity (the car's, ω × r on top; a hub's own for a wheel; a caller's push such as a ram's on top): the crash launch (2.2-7.2 m/s outward, 2.1-3.3 m/s up, 0.14 m out and 0.08 m up) and the popped wheel's kick (1.2 m/s out, 1 m/s up) are gone. It meets every car's hull the same way, its own's too: the own-car seat (`LooseShape.seatFor`, `SEAT_S`) is gone, and a keyframe's loose block no longer carries it (one number fewer per body). A side a part's point is in (a car's flank, a prism's side) moves it only by closing on it, against that surface's own velocity at the point (a car's velocity and spin, a moving prism's plan velocity), so a car or a press driven into a part shoves it and a still side moves it not at all. A top (the ground, a prism's top, a car's top it came down onto) puts out what came through it, as before; a car's top holds a part's point only if the point came in through it that slice. A clip of 170 or before no longer reads.
 * 172: a loose part rests only on rows that hold it up (a face flatter than the body's friction cone, `HOLDING_NY`): a side it is in (a car's flank, a wall) is no resting point, so a part torn off inside a car's body that nothing moves into falls out under gravity to the road instead of sleeping where it tore (a sedan's front bumper 0.4 m into its nose slept 0.264 m up; it now lands on the road). A part leaning on a wall with two points on the ground sleeps after `TWO_POINT_REST_S`, not at once. A clip of 171 or before no longer reads.
 * 173: a torn bumper's mass is its class's torn piece, front or rear (`ClassStats.bumperKg`: the cover or face bar, the beam and the police push bar staying on the car): sedan 5/6, hatch 4.5/5.5, suv 7/7, police 7/7, muscle 27/25, truck 28/30, monster 80/65 kg, where every bumper was 8 kg (`BUMPER_KG`); a torn mirror's is its class's (`ClassStats.mirrorKg`): sedan 2.3, hatch 2.5, suv 3.5, police 2.3, muscle 2, truck 2, monster 9 kg, where every mirror was 1.3 kg (`MIRROR_KG`). The wind moves a flying bumper or mirror by its own mass. A clip of 172 or before no longer reads.
 * 174: an open door, hood or boot lid feels the wind (`windPush`: the panels' airflow, ∝ v² to 40 m/s, beating at the flutter's clock, as a rearward push on its swing), so at highway speed an open boot lid swings toward shut and flaps and an open door is swung shut; and a lid's swing reads the car's vertical acceleration (uncapped; the door-swing sample carries the vertical velocity, two more part-state doubles), so a landing on the wheels swings an open lid shut (a sedan's latches from 2.5 m, a hatch's from 2 m). The hood swings on the boot lid's hinge law (16 kg on struts, rear-edge hinge, 32° stop): a front crush past its ajar (0.05) springs it, and it rises open. A gas strut's lift fades to none over the last 0.3 rad to shut (`STRUT_TAPER`: its arm about the hinge goes; hatches, liftgates and the hood, not a deck lid's torsion bars), so a strut gate's weight wins there, and a latch's pop lifts a sprung one past it. A swing lives outside the car's collision cage: the cage takes a hood's and lid's crash pose alone. A part swung shut onto a crash jam latches if the jam leaves its free edge within 5 cm (`LATCH_REACH_M`), and only fresh crush springs a latch again. A lid torn off its stop by a striker leaves with the striker's speed alone (no 0.8 m/s lift, no 1 m/s floor). A clip of 173 or before no longer reads.
 * 175: the side-hit fuel cut-off is gone (at the owner's call): a side hit past 10 g no longer zeroes the gas and the boost for 3 s, so a car sideswiped or t-boned drives on under its pedals at once, and a clip's keyframe flight block no longer carries `stalledS` (one double fewer; NET_VERSION 41). A clip of 174 or before no longer reads.
 * 176: one knock law for every striker (`knocksDown`): a standing figure's speed change in a sticking hit, the striker's mass × its own velocity toward him over its mass plus his 101.4 kg, at 1 m/s or more. A car runs a lawn guard, the VIP or the walker down from about 1.1 m/s along its touched face's normal (it took 4 m/s of ground speed at any angle); a torn part or popped wheel now reaches a guard or the VIP too (`looseRunsDown`): he is thrown standing still (a strike's `loose` byte) and the part strikes his dummy where it lands. A clip of 175 or before no longer reads.
 * 177: a clip carries the hits the dummies' world struck its cars with (`ClipPartHit`: a torso on a pane, a knocked prop or carton on a mirror, an unlatched door, hood or boot lid, a hanging quarter panel), and a replay applies each at its step instead of re-running that world; a clip of 176 or before no longer reads.
 * 178: a latch that lets go no longer sets a lid's angle: its pop spring throws the free edge up at `LATCH_POP_MPS` (2 m/s) and the swing carries it on from where it is (a hatch's struts then lift it to its stop over real frames). A sprung hood only slightly unlatches: it rises onto its safety catch (`HOOD_CATCH_M`, 4 cm above its crash pose), held there by its pop spring and struts. Before, the first step past the hood's ajar set it 17° open in one step and its struts swung it to its 32° stop. A clip of 177 or before no longer reads.
 * 179: a car scratches another's paint where it slides along it in a pair contact (a stroke list per car; its episode tracker rides the keyframe's part state, 55 doubles more); a keyframe carries a car with only scratches in its wreck section, without solver state; a clip of 178 or before no longer reads.
 * 180: a car-car slide's paint strokes lie on lanes across the heights the two bodies share at the contact (`satCars`' `patch.low`/`patch.high`), each 0.2 s commit on the next lane (golden-ratio steps, 10% clear of each end), not all at the patch's mean height; the scratch tracker per face carries the band rows and the lane (65 doubles in the part state, was 55); a clip of 179 or before no longer reads.
 * 181: a paint stroke is kept only where the car's paint is drawn: each commit cuts its stroke to the run on the style's paint cover (the `CAR_SPRAY` texels whose rest fragments pick that face and take scratches by their primer) and drops one off it, and a band of no heights makes none; a clip of 180 or before no longer reads.
 * 182: every contact where the painted body slides cuts its paint through `DeformableCar.scrape`: a body row on the ground, a ramp or a prism's top (`scrapeWorld`, its normal kept whole, so a roof slide marks the roof; cut by the surface's ribbon material) and the footprint along a wall or prop's side (`scrapeSide`, over the patch the footprint has in the face; cut by the prism's prefab material: a course wall's concrete 1.3, steel 1.2, wood and rubber 0); a stroke needs a slide of 0.5 m/s (was 1.5) and a press of 0.75 m/s (was press × cut); a clip of 181 or before no longer reads.
 * 183: the bumpers take paint strokes: a slide on an attached bumper (its rest box) feeds a stroke as the body's paint does (`TAKES_SCRATCH` gains the four bumper finishes), and the paint cover counts the bumper skins but not the fittings drawn in their meshes (exhaust tips, tow hitch, band inlays), so their strokes are kept where they show; a clip of 182 or before no longer reads.
 * 184: each class drives on its own tyre (`TYRES`: road, all-terrain, mud). On loose ground (dirt, gravel, grass, sand) the tyre multiplies a wheel's grip (road ×0.9, all-terrain ×1.15, mud ×1.4) and rolls at no less than its floor (road Crr 0.45). The classes' pace is spread for the ground: muscle top 215 km/h, SUV 190, truck 175 (turn 1.4, grip 35), monster 160 (turn 0.9, grip 30), hatch turn 1.55; a clip of 183 or before no longer reads.
 * 185: a fixed face's shove stops the whole spin that sweeps the wreck's deepest drawn vertex into it, roll and pitch with yaw (`stopTurnInto`, `faceExit.offY`, `tipBody`: the plastic impulse at that vertex goes through the body's world inverse inertia), so a vertex above or below the centre also tips the body, and a lying wreck no longer rolls through a wall while a rail pins it; and R sets the righted car on the ground layer under it (`recoverInPlace` with `layOnGround`) instead of at y 0; a clip of 184 or before no longer reads.
 * 186: a tyre's footprint reads a tread ring's crossing of a face's edge on the drawn ring, its centre off the hub by the ring's offset at the tread's width as its points stand, not at its radius scale (a monster's shoulder grazing a ramp's side read 5 mm inside its tread and missed a crossing 2.3 cm deep); a clip of 185 or before no longer reads.
 * 187: a box prism (a course wall's piece, a prop's box) is met on the face of the axis the footprint entered by, else of one a body axis lies along, else the one it is least deep along (`footFace`). A race wall's panel is no longer always met on its wide side, and a long box no longer defaults to its wide side, so a nose-on hit on a wall's free end arms a crash at its barrier speed instead of bouncing; a clip of 186 or before no longer reads.
 * 188: the cage (a car's contact shape) refits when a cluster map or a cage corner has changed enough to move one of its vertices more than 1 cm, not only when a mass or hub has moved that far (`movedSince`): a wreck whose maps kept turning while its masses stood rested on a cage up to 8 cm off its drawn body; a clip of 187 or before no longer reads.
 * 189: traffic waits for crossing traffic at junctions, stops for any car in its path (one facing it included), backs up for room before it edges round a stopped car, and steers and corners on its class's turn and tyre grip; a wrecked traffic car stops; racers yield to traffic crossing their way and keep to their own half round a blind bend only with traffic on the course; the contact guard acts from 0.1 m/s (`ARM_CLOSING` / 2), so a clean driver meets no car closing fast enough to arm a crash; the stall rule, not the still rule, resets a still AI racer in a reset race; so a replayed race's traffic and racers move differently; a clip of 188 or before no longer reads.
 * 190: Survival hunters and race police read the tyre and surface grip under them as racers do (shared turnRate/arcSpeed/tyreHold/brakeOver): steering lock, the pack guard's yaw cap and a hunter's arc speed change off pavement and wherever a class's turn differs from 1.5; Survival's pack recalls a crashed cop as a wrecked one and a drop-in replaces it, so a replayed Survival pack or race police moves differently; a clip of 189 or before no longer reads.
 * 191: a squeezed wreck's body seats on its cell's rest, where its clamp measures the cell from (`seatOffset`), not on the rest plus its earlier hits' damage: a dented, squeezed wreck whose seat stood past the squeeze's length cap walked its body 1 m/s through its own masses while it rode it, bent its shape by up to 1.2 m with no contact, and the next contact's shape match pulled it back 0.4 m a slice (a derby wreck's 10 cm zip); a clip of 190 or before no longer reads.
 * 192: a tyre on another car's top meets it as on the world: a rigid tread pushes along the face's normal, and a tyre in its springs has the plan pull of its face, with the reaction going to the car under; a clip of 191 or before no longer reads.
 * 193: the weight a car bears on the car under it is a force: kept per second and taken over the carrier's own slice, not one slice's impulse handed whole to the carrier's next slice; a clip of 192 or before no longer reads.
 * 194: the weight a car bears on the car under it is kept with the time it was borne over and taken at that rate over the carrier's slices, the rest waiting, so none is lost when a short slice follows a long one; a keyframe's flight block carries it (`FLIGHT` 102 -> 104 doubles); a clip of 193 or before no longer reads.
 * 195: the cage's two header boxes stand with their tops on their glass's top edge, front and rear, for every style, so a tyre or a belly on a roof meets the drawn roof there, not a cage-only ridge; a clip of 194 or before no longer reads.
 * 196: a police light bar tears once the contacts of a slice press it into the roof harder than its mounts hold (100 kg), whoever presses it (another car, a prop, the ground on a roll), not when the roof under it has sunk 12 cm; a clip of 195 or before no longer reads.
 * 197: a wreck at rest on two contact rows falls asleep after a second at rest speed, as a loose part on two points does: one rocking on its flank between its rows no longer stays awake; a clip of 196 or before no longer reads.
 * 198: a wreck's own faces never yield to the ground or a wall (a wreck takes no load crush): a wreck landing on its roof or flank no longer records a crush its body never shows and sinks its points into the ground, or has its push off a wall cut short; a clip of 197 or before no longer reads.
 * 199: withdrawn (a squeezed body's set kept its height, and a free shape step took the cloud's net roll out): it went live with four rows red; a clip of 198 or before no longer reads.
 * 200: 199 taken back, the simulation of 198 again; a clip of 199 or before no longer reads.
 * 201: a squeezed body's mass that strays from its set distance to the cell (a crush springing back, or nearer the cell than a zero or bowed-out set once quiet) is put back on it in plan, its height kept (clampMass), not radially toward the cell: a wing or bumper under the cell no longer climbs toward the cell's height with every spring-back and pull-in; the roof, nearly over the cell, keeps the radial pull; a clip of 200 or before no longer reads.
 * 202: Survival's pack rams a boxed-in human that squirms: a human with units (wrecks too) and solids within 12 m on 5 of 8 headings, units on 2 of them, that holds 20 km/h or over (and under 14 m/s) for 6 s in all (the wait holds while it sits still and starts over when it leaves the box or drives off) is backed off from to 60 m by every unit after it and charged flat out, and again once within 10 m, instead of eased up to at a creep; once the wait is up, leaving the box no longer clears it, only a drive-off over 14 m/s or 3 s of sitting still; a replayed Survival run with a human boxed in and squirming for 6 s moves differently; a clip of 201 or before no longer reads.
 * 203: Survival's pack ramps its aggression: a(t) = 0.25 from the green to 30 s, then 0.25 + 0.75 x ((t - 30) / 60)^3 to 1 at 90 s; the cops added after the formation are a of the old one-per-12-s schedule, only the nearest ceil(a x units) units seek a hit while the rest shadow a moving human 12 m or more behind, attack reach is x(0.5 .. 1), head-on rams, brake-check blocks and slam lanes open at a >= 0.5, a unit driving at its target lifts to meet it no faster than 9 .. 60 m/s closing, the squirm ram's run-up is 15 .. 60 m and its turn-back 5.5 .. 10 m, under a = 0.5 a seeker drives into the tail of a player over 20 m/s instead of queueing, and the formation's units that do not seek a hit fly the first 13 s at full aggression; a replayed Survival run moves differently from the green on; a clip of 202 or before no longer reads.
 * 204: a cruiser's push bar folds back onto its bumper as the bumper crushes, four times as far as the bumper's crush (`barReach`, `PUSH_BAR_FOLD`), read linearly between the bumper's two corner masses along the car: its box in the cage stands ahead of the cage bumper's face, read at the box's own x, by what is left, and the drawn bar folds the same, and a wall no longer holds its bumper's particles a bar's reach (9 cm) back (`noseReach` gone), so the wall meets the bar through the cage as it meets any solid: at 56 km/h the police's nose crushes as the sedan's does with 6 cm more travel for the bar's fold. A load-crushed car poses its parts as a wreck's are, and a reset puts the drawn bar back at its reach. A clip of 203 or before no longer reads.
 * 205: the black band inlay merged into a drawn bumper (sedan, hatchback, wagon, pickup rear; hatchback and pickup front) stands 1.5 mm off the face along each fascia row's normal (was 1.5 mm "out" only) and stops 1.5 mm short of the bumper's end, and the rear plate (pickup, monster) stands 6 mm off a fascia that reaches the platform plate's face: the hung bumper pose, a torn part's shell and facing, and the bumper boxes read those drawn vertices, so hung and torn bumpers and plates on those styles rest and collide a few millimetres differently; a clip of 204 or before no longer reads.
 * 206: the drawn door skin stands 2 mm, down from 3 mm, over the body side, and the arch lips grow (hatchback .018/.055, sedan and police .010/.040, wagon .017/.060, pickup .024/.070, monster .028/.090): a torn door and a torn arch panel fly as their drawn shells and a hung door lifts by its drawn box, so their loose shapes move (the door box's min x by 1 mm, the torn arch panels' centres by up to 6 mm; coupe unmoved); mirrors, the cage and every collision build are unmoved; a clip of 205 or before no longer reads.
 * 207: a cruiser's tap on a car at a few m/s is a pair contact again: when the hit is on its nose, its push bar's fold, up to 9 cm, counts in the contact's reach past the outlines (rounded up to the cage lattice's 5 cm step), so the contact holds as long as the bumper's crush keeps the faces off each other; a hit on its flank or tail reads the outline as any car's; a clip of 206 or before no longer reads.
 * 208: the coupe's window surround (front pillar, top and rear edge beads) is the body's, not its doors': a torn door and a hung door read the drawn door without it, so the coupe's door box (max x 0.1287 -> 0.1273 m) and torn door's loose shape (centre y -2.5 mm, half height -2.5 mm) move, and a torn door's sill and strips fly at their rest shape, not at their last dent; the other six styles, the arch panels, mirrors, the cage and every collision build are unmoved; a clip of 207 or before no longer reads.
 * 209: the drawn push bar keeps 4 mm of reach where its bumper's crush folds it flat (it lay in the fascia's plane); the hung bumper pose and a torn bumper's facing read those drawn vertices, so a cruiser whose front bumper is crushed 2.15 cm or more at a corner hangs a hair differently where the ground is near it, and tears a hair differently; a car that is no wreck no longer re-poses its doors and bumpers every frame as it drives: it re-poses when a lift stands, when the ground under its plan corners changes by a cm, or when its masses move, so on flat ground those parts stand at their last pose on the masses; the cage's bar box and every collision build are unmoved; a clip of 208 or before no longer reads.
 * 210: a tyre reads a static surface whose slope turns under its tread enough for its arcs to rise over its rings' bottoms (a crest, a bank's edge, a sharp fold) with its whole footprint, as it reads a car's top, not only its rings' bottoms turned to the surface under its hub: a tyre over a crest under its tread no longer reads it up to 9.5 cm low; a clip of 209 or before no longer reads.
 * 211: a box meets a body from the side its centre of mass is on, not the side its footprint's middle is on: a wreck lying across a thin wall (a truck wedged on its roof between a rail and the arena wall) is no longer pushed out through it once its footprint's middle passes the wall's midplane; a clip of 210 or before no longer reads.
 * 212: a respawned racer's AI starts its line from the spot's own sample of the course, not the nearest centreline point on the whole course: on a course that crosses itself (the figure-8, the stunt course's bridge) a racer respawned beside the crossing keeps its own strand; a replayed race with a respawn near a crossing moves differently; a clip of 211 or before no longer reads.
 * 213: a car that drives into another at under 3 m/s relative (a push: a PIT's touch, a nudge on a parked car, also on a car already armed) arms no crash on itself and keeps driving, the car it pushes is armed as before; a slide along a flank at a higher relative speed is no push; who pushes is read along the line between the two cars' centres, so a PIT with the cop's flank on the target's rear corner is a cop push; a car in the rigid step reads another car whose masses run as a surface moving with it (only where it moves away from the car), not a fixed face; a replayed run where a car touches another at under 3 m/s, or drives against a moving wreck, moves differently; a clip of 212 or before no longer reads.
 * 214: a car whose engine pair is squeezed together has the pair pushed apart in the body's plan, keeping its height split, to the length that meets the stretched rule at rest, so the pair no longer swings in length each step when tilted and no longer rolls to its lift caps in a front hit (a wing that rose over it lies lower); wrecks and crashes replay differently; a clip of 213 or before no longer reads.
 * 215: the derby ring wall's collider stands 100 m and is 6 m thick (5 m out past the drawn 1 m), an invisible wall over and behind the drawn 20.5 m one, so a car whose jump used to clear the wall now meets it, and a wreck lodged in the wall is pushed back into the arena, not out through its outer face; a clip of 214 or before no longer reads.
 * 216: an intact car's centre of mass is the point `centreY` up its own axis, not its origin, so a box meets a leaning car from the side that point is on: a leaning car at a thin wall whose midplane lies between the car's origin and that point is now pushed to the other side; a replayed run with a leaning car against a thin wall moves differently; a clip of 215 or before no longer reads.
 * 217: a hit on a solid and a hit on a car whose masses run, in the same slice, are two hits: a push on an armed car no longer swallows a tyre's hit on a solid's side, and a strike on an armed car against a solid arms both; a replayed run where a car meets both in one slice moves differently; a clip of 216 or before no longer reads.
 * 218: a wreck's shape goals clamp each cluster to 0.85 rad about the cloud's own consensus turn (the mean of the clusters within half that of the cluster most others agree with), not about upright, so a wreck lying on its side or roof keeps that turn and its goals no longer pull its cloud back toward upright by up to 0.3 rad a step against its frame, while a crushed cluster that strays from the rest is still clamped; a clip of 217 or before no longer reads.
 * 219: the cage is mirror-symmetric: its triangulation on the -x side is the mirror image of the +x side's (before, each quad was cut on one diagonal and a crease read at another height on each side, up to the old left/right gap, half a metre at a wagon's roof edge), and a lattice node exactly one reach from a triangle is out of its reach on both sides; a tyre or hull point meeting a car's top, flank or nose reads a different cage height by up to that gap, and every car's cage-driven contact moves slightly; a clip of 218 or before no longer reads.
 * 220: the pair contact check tries a slanted node's ends even where its middle has no band of the other body's (it stands off the body by more than the window the band reads, or wholly under a lifted car that stands on its wheels, a bridged middle), so a node whose middle clears a rolled or pitched car's flank but whose end is on it reads that contact, and a rolled contact can go from none to 0.047 m (a cop's hood meeting a monster rolled 65° over); a node just inside the plan's reach keeps its reading where its ends read less; every contact of a rolled or pitched pair can read slightly differently; a clip of 219 or before no longer reads.
 * 221: the hood's crash pose is a fold, not a turn: a crushed hood (hinge value from 0.10 m of bonnet crush over 0.6 m) buckles into a ridge on its crease line (a quarter of the length the crush took off its chord, at constant sheet length; no rigid turn, lift or slide of the whole lid), rising smoothly over its first 2 cm of crush, and the cage's hood panel stands the same ridge (its crease ring held in the decimation, its across-the-plane triangles mirrored), so every car's cage hood moved, and the coupe and pickup wall hits and the sedan pair crashes with them; in the five-car fleet crash the pickup's hood now tears (hinge value 0.78) instead of staying on; a clip of 220 or before no longer reads.
 * 222: the tyre hold's sag spill shares a corner's missing room over the other corners by their room, not all on the one with the most: the drawn skin over a tyre no longer jumps between frames, and a torn arch flare (whose start and shape come from the held body skin) torn while a spill is active flies from a slightly different centre and shape; a clip of 221 or before no longer reads.
 * 223: two rules for a settled wreck (crash window closed, not squeezed): a fixed face with closed ends (a wall) holds it out whole while its deepest mass is within 2 cm of the face, the deepest row's push moving every mass once (a turning wreck's deeper part is pushed out mass by mass), so a driver leaning on a wall no longer crushes the nose a little more every slice, while a moving head or an open-ended solid (a post, a palm) still pushes mass by mass, and a re-hit that arms (its hull short of the face included) is armed before the face holds, so it crushes from its first slice; and a mass the crush clamp holds at its cap, once the contact has let go and only after a hit at or above the re-arm closing speed (a nudge's tail keeps the crush its inertia carries past its small stroke), loses its speed into the cap relative to the rigid body's there (centre velocity plus spin about the centre), so it no longer drives into the cap every step while the shape solver pulls it out (the pickup's nose no longer steps 2 mm when the solver's window closes); every wreck on a face or at its crush cap moves; a clip of 222 or before no longer reads.
 * 224: the glass reads its own frame: the windscreen has a second set of aperture corners hung on the chassis cell and the doors, not the roof mass (the roof lags the cell ~23 mm in a frontal crush), and its cowl corners take the cell's turn without its strain, so a 50 km/h full-width wall leaves the screen intact (2.8 mm against GLASS_CRACK 3.0) and a 56 km/h quarter-width wall still cracks it (6.5 mm); the contact cage, surfaces and load points read the windscreen cage as before and the masses move as in 223, and the windscreen shatters on the contact cage's reading only once the roof is crushed 0.1 m or more (a roof landing, as before; any other pane shatters on its own frame as before), so only which crashes crack or shatter the windscreen changes (a cracked pane is one a torso shatters, and the glass bits saved); a clip of 223 or before no longer reads.
 * 225: a pair of cars interlocked so far that their outlines' normals cancel (the mean under a tenth of its nodes' weight) takes the line between their centres as its contact axis, where a 2 mm offset turned it 40 degrees to either side; the staged crashes' axes did not move; a clip of 224 or before no longer reads.
 * 226: the sedan's and police car's cage hood lid rests on the cage's deck edge (4 mm over the belt) instead of 1.6 cm over it, with the plain lid's width, vertices and crown, so its top stands up to 16 mm lower over the front fenders' crest (it read up to 30 mm over the drawn crest; now up to 14 mm), and their cage hull holds the shoulder-top point at each station of the rear half of the hood's span, which the decimation took for one long chord that read 3-4 cm off the drawn fender at the tyre's strip (now at most 7 mm over and 14 mm under the drawn fender there; 36 over and 21 under before); those two cars' cage gains 10 contact points on the front fender shoulders; a tyre or hull point meeting their hood or fender reads a cage height up to 2.2 cm lower there, and their cage-driven contact moves slightly (the sedan pair crashes moved; the sedan's and police's 48 km/h wall hits did not); a clip of 225 or before no longer reads.
 * 227: the tyre hold's sag pass no longer lifts a corner that carries a small share of a sag point by the point's whole shortfall: a corner takes the shortfall over its carried share, with the ramp, so a crushed row sat at a tyre's front rises up to ~40 mm less (the fleet pickup's: ~24 mm against ~64 mm) and the skin down its carry chain no longer goes up and back down; the drawn skin moves, and so does a torn arch flare (its start and shape come from the held body skin) torn while a sag hold is active; a clip of 226 or before no longer reads.
 * 228: a squeezed wreck's set (the crush its clamp keeps) also becomes the rest of its shape goals once the pinch is over, as a one-ended hit's set does, while a contact still loads it: the goals no longer pull the cell, the frame and the planted hubs back against the clamp for the whole contact window, so a squeezed wreck driving away from a corner no longer has its hubs and rear bumpers creep 0.2-0.5 m further into the car; a held squeeze is unchanged; a clip of 227 or before no longer reads.
 * 229: a squeezed wreck's set (the crush its clamp keeps) is kept across a new hit instead of being zeroed, so the hit no longer takes the whole dent into the shape rests a second time and no dent pops out (a nose hit on a press wreck dropped its tail's set from 0.56 to 0.36 m); and past the pinch (no plate holds it any more) a particle's set grows only to the one-ended cap less the springback a crush held at it takes off (the hit's stroke under maxCrush times the corner weight, as a fresh car's deepest set), or keeps its current set if that is deeper, instead of the squeeze clamp's 1.65 m, so a hit on a once-squeezed wreck no longer ratchets its set through the shape goals' rest (since 228 a 7.5 m/s hit set its rear bumpers 1.57 m deep where a fresh car takes 0.28 m) and a clean end sets no deeper than a fresh car's; a held squeeze is unchanged; a clip of 228 or before no longer reads.
 * 230: a hunter's pack guard reads a knocked-out mate as the stopped obstacle it is (it read it as pulling out at 8 m/s, so a cop closing at 20 m/s on a wreck 12 m ahead judged it 1 s away, not 0.6 s, and only lifted the throttle, never braked); the police's guard is unchanged; a replayed Survival run where a cop meets a wreck moves differently; a clip of 229 or before no longer reads.
 * 231: a squirm ram's run-up point lies out through the box's open side (the middle of the clear arc of headings from the human nearest the unit's bearing), reached slowly enough to turn round there, and the charge comes in straight along that line, where the run-up along the line out from the human bent the charge round the box's walls and past its open side (the first charge missed; only a second, ~16 s after the wait, landed); a replayed Survival run with a ram moves differently; a clip of 230 or before no longer reads.
 * 232: a squirm ram's charge flag clears within the hit distance before it can set again on the run-up line (where every way out was within about `RAM_HIT` plus a car length of the human, a unit that had hit kept charging into it), and the run-up search widens the clear arc at most 3 steps (45 degrees) either side of the first clear heading, so each unit keeps its own line instead of all taking the one opposite a lone solid; a replayed Survival run with a ram moves differently; a clip of 231 or before no longer reads.
 * 233: a Survival hunter that seeks a hit swings its tail into a target at 6-20 m/s that overtakes it with its nose angled in at the hunter's rear wheel (handbrake 0.45 s, lock away from the target, throttle 0, then not again for 3 s), the derby's swipe; derby outputs are unchanged; a replayed Survival run where that geometry occurs moves differently; a clip of 232 or before no longer reads.
 * 234: a Survival cop that replaces a wrecked, crashed or lost one while the player moves at about 11-30 m/s may drop in as an ambusher: parked braked with sirens on 80-120 m ahead of the player's carried velocity, 5-20 m beside its line (12 m either side of a solid's face across the line), out of view, one at a time, held until the player is within 30 m or has gone by it (or 25 s), then leading in for 2 s before it hunts; the pack guard reads it as a stopped obstacle and the hunting, bust and chaser counts omit it until it wakes; the search reads no dice; the police's lead-in is unchanged; a replayed Survival run where a cop is lost while the player drives moves differently; a clip of 233 or before no longer reads.
 * 235: a racer reads its place in the race: further from first it plans corners faster, brakes later, closes faster on a car it passes, yields less, and its contact guard looks for crossing cars over a shorter time; the leader drives as before; the figure-8 course is rebuilt (30 m loops into a 90 degree crossing, a 24 m walled road of mud dished 1 m, its trees and props moved); a replayed race moves differently; a clip of 234 or before no longer reads.
 * 236: a course may sink shallow pits into its ground (`environment.pits`: a cosine bowl lowering the stamped road, runoff and terrain together); the figure-8's crossing sinks 0.4 m at the centre of the X, easing back to the road's level 22 m out, and only the crossing stays mud: each loop is dirt for its first two thirds out of the X and asphalt for the last third back in; a replayed figure-8 race moves differently; a clip of 235 or before no longer reads.
 * 237: a racer behind the leader contests a crossing: a racing rival crossing its way at least 60 degrees off that it reaches no later than the rival does, give or take its difficulty's misjudgement scaled by its place (medium up to 1.6 s late, easy 1.2 s, hard only when 0.15 s first), is neither braked nor steered for by its contact guard, nor passed round or followed by its plan; a trailing racer guards crossing traffic over its whole 1.5 s again; a replayed race moves differently; a clip of 236 or before no longer reads.
 * 238: the figure-8's mud stops one node shorter at each of the crossing's four ends (about 16 m out instead of 18-21 m), so the grid's back rows start on asphalt or dirt; a replayed figure-8 race moves differently; a clip of 237 or before no longer reads.
 * 239: the figure-8's mud is only the diamond where its two roads overlap (12 m out along each arm from the crossing, a new node at each of its four ends); the arms past it are the loops' asphalt coming in and dirt going out; a replayed figure-8 race moves differently; a clip of 238 or before no longer reads.
 * 240: a racer in a race stays on the gas: braking keeps a tenth of the gas; any car holding it under its clear-road speed (traffic, a rival, a cop, a wreck) is gone round at once on a free line of its own (the nearest lateral clear of every car ahead, no fixed lanes), a lane with a stopped car in it within the look-ahead counts as held, and with every line held it goes for the biggest gap on the gas (never a stop short; at a crossing the other arm's road counts as room); its contact guard never brakes for a stopped car, a wreck or a stopped cop (a handbrake flick away from a live one it cannot steer clear of instead), nor a racer under 3 m/s or about to be busted; a car closing from behind is evaded (gas down, lane clear of its nose), a racer near a bust drives out with full gas and boost, and one facing well off its line reverses toward it; the figure-8's crossing is undished (its dish eases to 0 over the 16 m into the X and back out on an S-curve), so no ridge between its two roads throws a car; a replayed race moves differently; a clip of 239 or before no longer reads.
 * 241: a boxed-in racer (traffic, cops or wrecks holding every line) goes for the biggest gap, the line farthest from every car in the way (of the lane candidates and the midpoints between those cars, never within a lane of the car ahead), instead of the line the fewest cars hold, which put it onto a car's own line; a replayed race with a boxed-in racer moves differently; a clip of 240 or before no longer reads.
 * 242: more lamp posts, solid poles a car can hit: the oval's infield, stunt's left side, four-count's right side on its lamped stretch, the city's harbour and market routes, a row on rally and razor-shelf, both figure-8 loops' outer edges, and four tall floodlights round the figure-8's crossing; a replayed race on those courses that touches a pole moves differently; a clip of 241 or before no longer reads.
 * 243: the scenery service's solid props (lamp posts, street and verge trees, palms and rocks, and a bend's tyre stacks and cones, wherever a road edge whose wall is down lies within 70 m: oval 7, rally 14, city 40, stunt 2, four-count 166, dam-spine 64, razor-shelf 71, breaker-yard 84, figure-8 1, and 1182 in the National Mall's town-house corner) and, after them, its assets' solid kinds where an open road edge is within reach (bollards, kiosks and phone booths, saguaro and joshua trees, container and crushed-car stacks, jersey barriers, sponsor billboards and tyre walls: oval 3, rally 4, stunt 1, four-count 7, dam-spine 15, razor-shelf 13, breaker-yard 7, national-mall 21) are appended after every authored prop and chevron, with colliders; no authored index moves, but the solid set of those ten courses changes, so a replayed race on them that touches one moves differently; a clip of 242 or before no longer reads.
 * 244: razor-shelf's inside cut is a narrow gravel switchback down the shelf's face instead of an 18 m dirt chord (an 8 m trail, four 13.7 m hairpins, four rows of narrow negative hills down the trenches between its legs that sink the ground beside it into a steep slope, the cone rows on its cobble moved in to the narrower road) and its gates now count in order (a new `ordered` shortcut flag: a car that crosses the ground beside the trail to a later gate earns no lap and is flagged missed): a car that takes the cut laps about 23 s slower than before, and one that leaves the trail earns nothing until it gets back; a replayed Razor Shelf race moves differently; a clip of 243 or before no longer reads.
 * 245: scenery laid out as planners and games do it: the oval, rally and stunt stands move back and face the road (stunt's hand stand turned), the city's sidewalk is 3.6 m with lamps 0.8 m off the kerb, street trees every 10 m and facades behind the wider sidewalk, stunt's rocks 10 m out, hay bales into the yard band (10 m or more), the oval's billboards 1-3 m behind the barrier; a replayed race on those courses moves differently; a clip of 244 or before no longer reads.
 * 246: dam-spine is dressed (seven hills and three gravel mesas reshape the ground off its roads, a 38-prop construction yard, 50 delineator cones, 5 lamps, 60 rocks and 12 trees join its authored props, so every prop index after the yard moves), razor-shelf has sixteen hand-placed rocks and jersey barriers beside its inside cut (sixty more solid collider pieces; the props after the billboard are numbered sixteen higher), four-count's stand moves to the outside of its start straight and breaker-yard gains a 24-prop crate and barrier yard in its east bend (its later prop indices move); a replayed race on those courses moves differently; a clip of 245 or before no longer reads.
 * 247: breaker-yard's plant is built out: its two Havana spires (333 collider pieces each) are two 50 m cooling towers (eight circle colliders each, 18.5 m at the foot), its three hand buildings are stretched in place into 54, 60 and 38 m halls square to the loop, and 55 props join the end of its list (a 66 m smokestack, a fourth 64 m hall, 23 jersey barriers and 30 cargo crates outside the east leg), so every solid collider piece moves (1182 pieces become 587) and so does every scenery-service prop index after the authored list; a replayed race on breaker-yard moves differently; a clip of 246 or before no longer reads.
 * 248: four-count is dressed as its four zones: 406 hand props join the four it had (259 city buildings, 62 trees and rocks on the open edge of the woods roads, 72 canyon boulders, 13 bowl stands), so every later authored prop index moves; the scenery service's solid props change (181 to 277: verge density 3, new zone boxes, trackside rule off); nine gravel-topped mesas 11-17 m high on 20 m flanks raise the canyon ground and ground paint (on the terrain mesh's 8 m blocks) turns the bowl's apron concrete, the city asphalt and the canyon dirt (a car's grip there changes); a replayed four-count race moves differently; a clip of 247 or before no longer reads.
 * 249: a respawned car (a race or derby respawn, the disc, the recover key) holds what a new car placed there holds before it steps: no yaw inertia left from the last life's wreck step, a zero door motion sample and drive, the style's shared cage with an empty fit history; a car respawned and wrecked before its first ordinary step turns its first spin by the new inertia (sedan x0.99979, monster x0.99999 of a 2 rad/s spin, 0.44 mm after 2 s), and a reader of the car's cage between its respawn and its first step (prop knocks, people, showcase, corkscrew, figure strikes, the match phase box) reads the shared body, not the last life's crush (0.13-0.36 mm at the first node); a replayed race that respawns a car moves differently; a clip of 248 or before no longer reads.
 * 250: a derby driver whose escape from a wedge never got its car over `STUCK_SPEED` (a front-driven wreck with no driven wheel on the ground) lifts off the throttle for as long as the escape ran, then tries the other gear, in place of pressing on (`DerbyBrain`: seed 6 car 2 held the throttle without moving 4.23 s, now 1.63 s); a replayed derby with such a car drives it differently; a clip of 249 or before no longer reads.
 * 251: a hub of a car pressed once is pinned to its shove in later hits, a hub held at its pin loses its speed away from it only out of contact, a planted wreck's hubs ride the frame's seat step within the slice's net-translation budget, and a settled wreck leaning on a fixed wall holds its planted hubs on their pins (`deform-solve.ts`, `deform-contact.ts`): rear hubs crept 0.12 to 0.49 m into the car in the second after a wall hit at 38 to 65 km/h; a replayed crash into a wall or a press moves its hubs differently; a clip of 250 or before no longer reads.
 * 252: six contact rules. A rigid exchange carries a wreck at its whole body's motion, not its nose masses' closing speed (a sloshing wreck's masses changed 996 N·s against the 1356 N·s given, now 1356); a leaning or tumbling wreck's contact row no longer reads its roll and pitch as yaw (0.235 rad/s of false yaw, now 0); a wreck rolling roof-first into a face closes on it at its driving masses' own plan speed (it closed at 0 against 0.432 m/s); a rigid contact keeps a tumbling wreck's roll and pitch on its masses (`moveAsOneBody`: the roof read 4.86 m/s off the rigid motion, angular momentum moved 67 N·m·s, now kept); the pair SAT counts a banded outline node only where one of its own columns meets the other car's (`bandGrazes`: 0.750 m of plan contact at 6 cm into a roof, now none); and each Stack drop is placed 0.02 m above the first of its keel or a tyre to meet the roofs under it (a turned SUV's tyres started 18 to 39 mm inside the roof). A replayed crash between wrecks, a car set down on another, or a Stack run moves differently; a clip of 251 or before no longer reads.
 * 253: a quiet wreck's frame turns, between 0.045 s and the plant at 0.2 s after its last contact, onto the plane through its body masses' lifts (`seatTilt`: a 0.03 rad lean read as a 62 mm nose lift in the frame, now as the frame's pitch), and a hub a deep crush frees rides the cage's mean motion and keeps the place the crush leaves it (`rideCage`: a 1.5 m/s slide left it 299 mm off its cage in 0.2 s, now within 30 mm; its travel is its shove): a replayed wreck comes to rest at a different attitude and a deep-crushed one's wheels, tyre hold and cabin bay move differently; a clip of 252 or before no longer reads.
 * 254: the rules for a wreck settling on its wheels act only on one that is: the frame's tilt (`seatTilt`) and the planted hubs' ride of the seat step need the body's spin under `REST_SPIN`, and a hub's speed is held to its pin only while every attached hub is within `HUB_GROUND_RADII` tyre radii of its floor (`standsOnHubs`). A monster that hit the slab at 48 km/h was still pitching at 1.8 rad/s with its tail 2.6 m up when they acted, and ended with its front hubs inside the slab; it ends on top of it. A replayed wreck still turning or with a hub in the air comes to rest differently; a clip of 253 or before no longer reads.
 * 255: the skin cluster tables (`skinXf`, `skinW`) change at a wheel arch: an arch point between the axles takes the sill's cluster share in full at the plant's edge, fading to 0 over `ARCH_SILL_BLEND` (0.3 m), where the sill rule hard-switched there (`skinZones.cellOnly` became `cellShare`), and a point's 4 strongest clusters are blended by `strongest`; the cage is skinned by the tables and the contact reads the cage, so a replayed hit on a wheel arch plays differently (a standing muscle car's right front and rear corner at 40 km/h: the arch lip's height no longer changes by more than 0.4 of its rest length); a clip of 254 or before no longer reads.
 * 256: `PushBudget`'s per-slice `STEP_CEIL` is scaled by the slice's share of its step (`beginSlice(dt, share)`), so a multi-slice step's drift of the centroid stays under the cap; a replayed step where a crushed part handed its excess to the cell (`clampMass`'s door pack) plays differently; a clip of 255 or before no longer reads.
 * 257: a wheel's tread footprint reads only its five ring bottoms (and the hub) over ground whose slope turns by at most about 0.08 m/m within reach (sqrt(2 TREAD_MISS / R) at the platform tyre) (`TREAD_MISS` 0.1 mm to 1 mm: the arcs may rise over a ring bottom by up to a millimetre, it was 0.1 mm), so a wheel on gently bending ground rests up to 1 mm differently and a replayed car's ride height, and what follows, differs; a clip of 256 or before no longer reads.
 * 258: `Math.tan` is replaced by `detTan` (`kernel/det-tan-core.js`: fdlibm's tan from + - * / alone) in banked track heights, car-load caps, derby walls and the draft cone: SpiderMonkey's `Math.tan` differed from V8's in the last bit on 3.8 % of inputs, so the same bits now run in every browser; a clip of 257 or before no longer reads.
 * 259: an open-world street tree's collider is its trunk's post (`streetTrunk`) in place of the conifer's crown steps, so a replayed car that fell or flew through a street tree's leaves, or met its trunk, plays differently; a clip of 258 or before no longer reads.
 * 260: a racer gives up a shortcut mouth when another racer is close behind or abreast of it (within a second of its speed) as it brakes for the mouth, drops a pass line whose lane change cannot finish before it reaches the rival ahead (it follows instead; for a rival cutting across its way only the side that rival drives into) and keeps the side of a rival it is on, and on a course whose loop crosses itself (the figure-8) the racer that reaches the crossing later than a rival on the other arm (both judged by arc over current speed, only rivals this brain drove within the last step) slows to arrive after it has cleared, and a boxed-in racer counts gaps within half a metre of the biggest as equally big (the one the fewest cars hold wins, then the nearest its planned line) and follows a moving car in its way, rather than passing it, when it would fly a crest ahead, so a replayed race's AI racers take other routes, lines and speeds; a clip of 259 or before no longer reads.
 * 261: a thrown dummy lying asleep no longer puts the dummies' world on the 6x3 solver (only an awake one does), so knocked props and a re-woken dummy move otherwise; a clip of 260 or before no longer reads.
 * 262: the drawn body's tub end walls (a bay's front wall, a bed's cab wall, the tail cut's jambs) take their own corner vertices where the shared normal leans against them (`splitTubEndWalls`: 13 to 33 a body, tub points only, none a panel takes) and the A-post sails' closed ends and edge walls split at `CREASE_DEGREES.post`, so the paint cover (`paintCover`, which picks a texel's face by its corners' normals) covers different texels and a replayed scrape clips its strokes differently; and the pickup's and monster's squared arch lips place their stations by the outline's turn and length (`LIP_TURN_SHARE`) in place of equal angles, so their torn arch panels fly as different shells (the pickup's front arch centre y -0.0582 to -0.0611 m, the monster's 0.0022 to -0.0004); the cars' masses and cages are unchanged; a clip of 261 or before no longer reads.
 * 263: a bumper's band inlay stands 3 mm off its fascia, where it stood 1.5 mm (`BAND_PROUD`), on the sedan's rear, the hatchback's front and rear, the wagon's rear and the pickup's front and rear bumpers, so the paint cover (`paintCover`) of the sedan, hatchback, wagon and pickup holds different bytes and a replayed scrape on those bumpers clips otherwise, and a torn bumper there flies as a shell 0.5 to 0.75 mm larger (measured on the sedan's, hatchback's, wagon's and pickup's rear and the pickup's front); a bumper lamp's cells and strips are re-spaced over its lens (`LAMP_SHAPE`) and one lying over a band rides the inlay's lift (`bandLift`), which moved no stored state in the same crashes; crash results, masses and the cars' states are unchanged on all seven styles; a clip of 262 or before no longer reads.
 * 264: the drawn rear glass tucks its base row under the deck lid, tailgate or cab back (`rearGlassSink`, a drawn-twin field; the cage keeps the unsunk pane), roof rails and the glass panel stand on the drawn roof mesh (`roofMeshY`), and a plain-wrap bumper's band inlay is lifted along its open band's normals with its buried back dropped, so the paint cover (`paintCover`) of the wagon, coupe and pickup picks other faces for some texels (the coupe's table by 0.4 %) and the pickup's torn front and rear bumper colliders move by under 0.4 mm: a replayed scrape on those cars clips otherwise and a torn pickup bumper flies otherwise; cage shapes, masses and crash results are unchanged on all seven styles; a clip of 263 or before no longer reads.
 * 265: a bridge pillar's base reaches 0.3 m under the lowest ground under its ring (`lowestGroundUnder`), where it reached 0.3 m under the ground at its centre, so on dam-spine's falling face (4 of its 84 pillars) the pillar's hull in the dummies' world closes the gap that stood under its downhill side: a thrown dummy or knocked prop that passed there meets concrete; the cars' world is unchanged; a clip of 264 or before no longer reads.
 * 266: the body's deck edge and shoulder under a clamshell hood drop 3 mm (`recessShutLine`), and the wagon's side tail loop starts at z -1.94 (it double-covered the corner wrap from -2.08), so the wagon's paint cover (`paintCover`) holds different bytes (30296 to 30279 covered cells) and a replayed scrape on it clips otherwise; its torn hood shell, its colliders and the other six styles' stored state are unchanged in the same crashes; a clip of 265 or before no longer reads.
 * 267: the sedan's, hatchback's and wagon's bumper seam covers follow the body skin (seam points refined where a chord sags 5 mm and dropped on straight runs, a middle row where the skin bows, 8 mm proud where they stood 6, the triangles a bend doubles dropped), so the wagon's paint cover (`paintCover`) goes from 30279 to 30278 covered cells and those three styles' torn front and rear bumpers fly as shells 1 to 4 mm larger or shifted; cage shapes, masses and crash results are unchanged on all seven styles. And people's drawn triangles, which a shot's hit test reads posed, change: ears lie back against the head with a root in the skull, a cap's crown follows the skull with the hair tucked under it, a man's hairline is a smooth ramp, a suit jacket's skirt is open at the front with a belt band behind it and its back hangs from the torso, the shirt's V is geometry on a man's suit, a woman's heeled foot stands on the floor (it was 10 mm under), and someone sitting on a stoop has her feet on the treads under them; a clip of 266 or before no longer reads.
 * 268: a cat or dog on a door's spur or resting by a rowhome door stands on the stoop's tread under it (`placeAnimal` sets `onSpur`, so `liftWalkers` lifts its `feetY`: a resting dog on the sill's step is 0.54 m up, where it lay at 0 inside the steps) and a lane-walking one is kept off a stoop's foot as people are, so a shot's chest test at an animal by a stoop reads another height; each paw is drawn on the ground under it; a clip of 267 or before no longer reads.
 * 269: a walking or running civilian's foot tips with its shin by three tenths of the shin's swing (`POSE_FOOT_FOLLOW`, was half), so the trailing toe no longer dips under the floor and a shot's hit test at a moving civilian's foot reads the new posed shoe; a clip of 268 or before no longer reads.
 * 270: a driver thrown out of a door launches seated: torso upright facing the nose and tipped 17.2 degrees toward the way out, upper arms 1.2 rad forward with the elbows bent 0.8 rad, thighs 30 and shins folded 90 degrees, starting at the pane's plane 1.15 m above the car's origin, or 0.07 m above the pane's middle where that is higher (a pickup's 1.42 m), with a 3 rad/s somersault about the level axis across the way out and a 4 rad/s turn about his own axis (he was laid 80 degrees from upright, head first), and he collides with his own car once every part is `CLEAR_MARGIN` (0.1 m) from its proxy in the dummies' world, at the latest 0.35 s; a windshield exit, every Range throw and a walker or figure run down by a car are unchanged (head first, no own-car collision for 0.35 s), and an older clip's stored event launches on the new rules. Drawn bumpers stand clear of the body side (`drawn` twins: the pickup's rear step face reaches 4 cm lower and its sweep tucks 5 cm, the wagon's rear ends move 4 cm inward and its face narrows from 0.10 to 0.08 m, the sedan's and police car's front ends stand -0.02 m where they stood 0.004, the hatchback's rear ends -0.02 where 0.008), so those styles' torn bumpers fly as the new drawn shells and their paint cover (`paintCover`) holds different bytes; the contact cage, the sim's bumper corners and the push-bar box are unchanged. And people's drawn triangles and heights, which a shot's hit test reads, change: men's shoe soles stand on the floor (they stood 16 to 18 mm inside it) and a trouser hem follows the foot over the ankle (`ANKLE_RISE`); underarm skin blended between torso and upper arm turns toward the rotation halfway between them as the arm rises (`ARMPIT_MIX`); someone sitting on a stoop has her hips where her own build's seat rests on the tread and her feet eased between treads, and from the first frame of sitting down to the last of standing up her `feetY` is her tread's height (it was 0, inside the steps), and a seated resident's chest is tested at her seat plus 0.55 m (`chestY`; it was `feetY` plus 1.3 m); a clip of 269 or before no longer reads.
 * 271: people's drawn triangles, which a shot's hit test reads: a woman's suit wears her shirt's V as a shell that rides her bust (it was painted); a hit civilian's head turns 0.8 rad and tips 0.1 rad at the snap (0.95 and 0.25) and the torso's twist holds -0.1 at 0.5 s and its roll 0 at 0.6 s (-0.2 and -0.1), the cheek arm following; someone rising from a seat leans 0.2 rad at 0.25 s (0.3); a clip of 270 or before no longer reads.
 * 272: the pickup's square arch lips end flush (`flushEnds`), so its torn arch panels, which fly as their drawn shells (`boxShape`), have a centre 1.0 to 1.2 mm different in x and 0.3 mm in z and a half depth 0.3 mm less on the rears, and its paint cover (`paintCover`) holds different bytes (28,804 non-zero texels, 28,837 before); the door glass's sunk belt row (`DOOR_SILL_SINK`) and the hatchback's welded frit are drawn only: every style's torn door shell, the contact cage, the masses and the wall-crash results are unchanged; a clip of 271 or before no longer reads.
 * 273: a stoop sitter whose stay is over 4.2 s walks between the door and her seat for the first and last 0.95 s of it (`readStoopSitting`), on the treads under her, and sits down and gets up 0.95 s further in, and someone standing at a rowhome's door stands on its landing (`feetY` 0.9 m, `onSpur` 1, held on the stone by `Stoops.keepOn`), and someone who flinches on a rowhome door's spur, or fights on its stoop, stands on the tread under her (`feetY` up to 0.9 m, `onSpur` 1; the flincher held on the stone), where she was at street height; people standing at a rowhome's door spread 0.35 m either way of it, not 0.8 m, so a pair keeps a body's width apart; a passer who flinches beside a stoop stays clear of its steps (`Stoops.keepOut`); and a car's hit on a civilian or a foot cop is tested and thrown from the height they are drawn at, not the street's; so a shot's chest test, a car's hit and a throw's start read another spot, height and posture; a refitted leaf of a car's proxy in the dummies' world takes its new place in the step it takes its new size (`setCuboid`), where it stood for one step at the old place and kicked a thrown driver by up to 16 m/s, and the open-world player taking over his own door throw starts seated (hips 30 degrees, knees 90) as every other driver does, and collides with his own car once every part is `CLEAR_MARGIN` clear of it, at the latest 0.35 s (it was always 0.35 s); a clip of 272 or before no longer reads.
 * 274: people at the doors of the two places on rowhomes' roofs (the pigeon coop, the rooftop deck) stand on and walk down the house's stoop as at the house's own door (`feetY` up to 0.9 m, `onSpur` 1, spread 0.35 m), where they were at street height, so a shot's chest test, a car's hit and a throw's start there read another spot and height; a clip of 273 or before no longer reads.
 * 275: someone standing at a stoop's door, or flinching on its steps, whom a neighbour's push takes past the stone's side gives way down the steps until she is a body's width (0.6 m) from the neighbour, so a third person at one side of a door stands on the step below (`x`, `z` up to about 0.64 m out from the door, `feetY` 0.72 m), where she was held on the landing inside the second, so a shot's chest test, a car's hit and a throw's start there read another spot and height; and a wreck's keyframe no longer holds the ground heights before its masses' move nor the grip under them, nor the frame's measured pose with its lean, height, climb and in-the-air marks, the mark that its floors were read and the two clocks of the lean and the height, which no step read; the ground heights kept are current only under attached hubs, and under the cell and roof while a deep crush folds them; a clip of 274 or before no longer reads.
 * 276: a torn quarter panel, arch, bonnet, boot lid, hatch gate with its glass or light bar flies as the shape the crash's last bake gave it, measured in the step it tears and not in its first flight slice (`readBakedSkin`, `skinTorn`), without the tyre hold's lift or the smoothed normals, where it flew as the skin the last drawn frame had written, so its shell's points, middle and flight move by as much as that frame was old; a keyframe holds the body's ride on its springs (`Suspension.state`), so a part torn soon after one starts where it did (up to 0.19 m and 8 degrees off in a derby), whether the car is asleep (a rested wreck still rising out of the ground was put to sleep), and the bake's cluster maps and roof imprint as doubles; a hit from the dummies' world on a pane or part acts on the live car as the float32 numbers the clip stores; a respawned car's springs start with no rise and no old motion; the dummies' world meets a swinging bonnet, boot lid, gate glass or door trim as its rest box, and a striker meets the boot lid over its rest width, where each was the box of the skin drawn when it was first asked; a mirror torn off a car lying over is posed before its door, whose lift off the ground measures it; and the compiled skin's wrinkle takes `detSin`, as the JS skin does, where it took the browser's own sine; and a ramp ball under a wreck is no longer read as a ramp's side (`sideOf`), which left the wreck speeds that were no number; and a car or a loose part on a wreck, and the wreck's own points at a ramp's side, read its surface moving about its masses' centre, not the stock car's (`centreInto`); and a wreck keeps the most masses any one solid of the slice's course pass holds, not the last solid's count (`faceContacts`); and a tyre at the side of a bridge deck with two different run-offs reads the edge where the deck's floor ends, up to 9.3 mm of height on dam-spine (`endsNear`); and a hit lifts the tail by its height over the struck car's origin, not over world zero (`impulseAt`), which moves hits on a road off height 0 and, on flat ground, hits on a car whose origin is off the road by however little (on its side or roof, in the air, on another car, or a wreck settled 0.2 mm over it); and a keyframe holds the panes, lamps and part poses of a car that is no wreck but stands otherwise than as built (`carriesWreck`), which started a clip with them whole and shut; a clip of 275 or before no longer reads.
 * 277: a post (`world/posts.ts`) hit from `leanMps` leans and stops the car without throwing it back, and from `breakMps`, or once it was bent 0.45 rad in all, breaks: the car crumples as at a wall met at the post's own `hitMps`, loses `costMps` (0.3 m/s at a sign, 2.4 at a lamp, 8 at a bollard) and drives on, where it was stopped dead, and nothing of the post is met again; a keyframe's course section holds the posts that lean after its knocked props (`course-key.ts`: prop, lean, bending; nothing when none does); and a car leaning past 2.9 degrees or lying on its roof, a whole car on a grade or bank over 5 % included, is struck where its drawn body stands (read 2.5 cm in, as an outline's nodes are), not at its flat outline, by a wall, a prop, a ramp's side, the fleet's slab, a press plate, a piston or a door rig, and not by one whose top it passes over (`leans`, `cutAcross`); and a wall or a prop meets it by the footprint of that tilted body, not by its untilted plan box too (`footprint`); and a car on its roof is no longer read as a level one when the step picks the cars it takes whole (`readHull`); and the derby's tyre stacks, containers and pads, which stand flush against the ring wall, go on 6 m behind their backs (`derby-ground.ts`), so a wreck lying on one is pushed out to the arena's side and never into the wall; a clip of 276 or before no longer reads.
 * 278: the tyres of a wreck whose drivetrain is dead rub at `CRASH.muSlide` times the grip of the surface under them (`car-air.ts` `GRIP`), as they did until the wreck became a rigid body, not at dry asphalt's on every surface: on grass (0.5), sand and mud (0.45), gravel (0.62), dirt (0.72) or cobbles (0.85) it slides farther and turns longer, and on asphalt and concrete it moves as before; and a wreck whose engine runs, at rest with its brake held and its wheel straight, sleeps after its second of rest as a dead one does, and the brake let go wakes it (`applyDrive`), as does its engine shot dead (`disable`), so `epi.holdWakes` is no longer among a clip's epicenter values and a car's keyframe holds the brake and handbrake of its last step (2 numbers); and a sleeping wreck wakes once a pair's push has carried it over 2 cm from where it fell asleep (`pushCar`), where it was left hanging over a bank or sunk in it; and a wreck's keyframe no longer holds where its hubs stood in its frame (40 numbers), which no step read; a clip of 277 or before no longer reads.
 * 279: the police car's light bar is a part of the cage on its own vertices, one box over its lenses, so the hull under it is the sedan's: the roof's side edge, where the cage read the floor pan at x ±0.6, z -0.6, is closed, and its nose, flanks and tail stand on the sedan's points; and a side pane, which is no part of the cage, bursts once a load has brought the roof 3 cm down past its top edge (`roofPast`), where it stood up to 10 cm over a roof pressed flat round it; a clip of 278 or before no longer reads.
 * 280: a car on its side or roof is read as it lies: a monster truck's 0.87 m body lift fades as it rolls over in the height band of every pair, a striker's box, a door's lane, a folded panel's scrape and a mirror's ground test (`cageLift`), where another car could drive 0.87 m into one on its roof with no contact; doors, mirrors, panels and the lid of a car tipped past 25 degrees, which no road does, are met in its own axes, by a striker and by a solid, and such a car strikes others with its drawn body's box (`sweepLeaning`, `leaningDoorMeetsSolid`, `carBox`); a lifted wreck meets solids and cars and steers about its true centre of mass (`liftOffset`), not its masses' centroid up to 0.71 m under it; a car that meets two solids in one slice leaves the second by the side the first put its centre on (`solidContact`); and a belly that faces up rests on no other car's top (`stepFreeBody`), where an overturned car under a falling one could be thrown 120 m up; and a cop under a bridge plans with the grip of the road he is on, not the deck's; a clip of 279 or before no longer reads.
 * 281: the bollards at the open world's block corners stand up to 2.3 m from where they stood (`BOLLARD_SPOTS`), so a car on the corner meets them elsewhere; a clip of 280 or before no longer reads.
 * 282: every car's drawn bumpers are one cover outside the skin from arch to arch (`bumper-covers.ts`), so a torn bumper's flying box and points, which follow the drawn mesh, are wider and reach further back, and a crashed car's bumper is posed at its seat plus how far its corners' masses moved, not at the masses' middle (up to 18 cm off the seat at rest), so a torn one leaves from there, in the shape the dent round it gave its cover (`bumper-ride.ts`); the contact cage and every hit up to the tear are as they were; a torn bumper meets the ground on exactly mirrored points (one or two had no twin, 12 to 17 mm off) and on those where its drawn shape stands out farthest, at the size it was crushed to (a push bar's post or a wrapped end sank up to 14 cm into the road), and sleeps when propped still against its car on one of them (every other torn part flies as it did); and the showcase's thrown bumper is the cover's size (1.464 by 0.228 m, was 1.514 by 0.237) and meets things on three boxes, its face and two ends, not on one that filled its hollow; and the police car's paint cover table moves with its push bar, whose top rail is 5 cm shorter and 4 mm lower, whose lower rail is 4 cm shorter and whose brackets are 4 mm slimmer in radius; a clip of 281 or before no longer reads.
 * 283: a torn bumper's flying box and points, which follow the drawn mesh, change in three ways: its lamps are built on other points, in the bumper's own mesh, and bend with its cover (`bumper-lamps.ts`); its grille or plate stands where the dented cover and the body behind it carry it (`fitting-hold.ts`), not at its seat; and each place of a cover is tied to the skin beside it, not to skin a hand's breadth off that faces its way better, so a hard-hit hatchback's or coupe's front cover does not stretch at its ends (`bumper-ride.ts`); a clip of 282 or before no longer reads.
 * 284: the sedan's and the police car's number plate hangs on the boot lid it is drawn on, not on the bumper (`FittingHold.onLid`), so a torn rear bumper of theirs flies without it, its box and points lower by the plate's height over the cover, and a torn lid takes it along; a clip of 283 or before no longer reads.
 * 285: a torn part rests where it is drawn: its contact points are the drawn points it would lie on (`supportShape`), not those farthest along its box's twenty ways (on a dented part a point's partner on the other side is the drawn point nearest its mirror image), it flies at its drawn scale (a mirror's too), and a torn door drops its mirror as a part of its own at the tear, so every torn door, hood, lid, arch, quarter, bumper and mirror lands, slides and lies differently; a clip of 284 or before no longer reads.
 * 286: the coupe's torn arches, quarters, lid and doors fly in other shapes: a torn part flies as its drawn mesh, and the coupe's changed (its sill stepped under the door, its arch lips' feet ran in up to half a metre under the floor pan, its lid's shut gap opened toward the tail); its front bumper, whose cover is fitted to the skin again, flies 1 mm wider a side (half width 0.732 to 0.733 m) and rests on other contact points; its quarter and rear arch panels, loosened and still hanging, reach 14 mm lower (`span` 0.234 to 0.220 m and 0.200 to 0.186 m), so a striker or the road meets the quarters earlier (nothing reads a hanging arch); its rear bumper, once dented, rests on contact points moved by under 0.1 mm; its paint cover is redrawn (27,719 to 27,468 texels), so a scrape keeps other strokes; every cage and every other style's parts and paint cover are as they were; a clip of 285 or before no longer reads.
 * 287: an open boot lid or tailgate is shut by the wall, solid prop, ram or car it meets, as a door is (`shutLidOn`), never past its crash jam: one held down while it rises does not latch and comes up when let go, a deck lid whose jam stands in the wall is left to come up, and a gate backed into a wall at about 10 m/s or more is wrenched off, so lids latch, hang and fly differently and what they meet with them; an undamaged parked car's tyres hold at 0.9 times the grip of the surface under them, not at 0.9 on every surface; the wagon's bumpers knocked loose hang level, not rolled about a corner, and leave the car so; a clip of 286 or before no longer reads.
 * 288: a quarter's and an arch's shell also has the 1 to 4 triangles beside it whose corners are all its own, so the side a torn one shows the wind (`facingOf`) can turn to another axis (1 of 41 panels torn in 54 wall crashes) and it flies otherwise; a clip of 287 or before no longer reads.
 * 289: the open world's solids changed: the graveyard's forty headstones stand (`headstoneProps`), a cellar lies under the garage (`cellars`), five businesses have rooms and doorways and two buildings a side door and a stair, so the walls round them (`interiorEnvelope`) and every prop index after the graveyard differ; a clip of 288 or before no longer reads.
 * 290: the open world's solids changed: the church and the flats' street doors are walls with doorways and rooms behind them where a solid block stood, the shelter has a front of its own, and a bench, a bin and a bike rack stand elsewhere, so every prop index after them differs; a clip of 289 or before no longer reads.
 * 291: ice and lying snow on the open world's ground take grip and brakes from every car no AI drives (dry driving is the same to the bit; deep snow leaves 0.35); a car towed by its tail steers after the cable; nobody small is felled by being walked into, only at 2 m/s and more; the card room's table stands elsewhere; bit 16 of a step's pedal byte marks a car just put back, which passes through the others (a clip from before never sets it).
 * 292: cars an AI drives lose grip and brakes on ice and snow too, and their driven wheels do not spin there (dry driving is the same to the bit).
 * 293: a clip carries the weather it is shown in (a byte after its realism), the ground's grip (`slick`) with each change of it, and input bit 32 for the light foot on ice; it carries what the game does to a car between steps: a door swung, a bullet's push, a pane shot. A knocked prop takes its share of the closing momentum from whole cars and wrecks alike, and a driver whose door has torn off leaves by the empty doorway. A clip holds every car of the course.
 * 294: the open world's solids changed: nine poles stand at the mouths of the alleys (`utilityPoleProps`), so every prop index after them differs, and the city's course has a lawn chair, the block party's 8 barriers, its grill, two tables and speaker more at its end; a wreck's masses take a shove from outside (a bullet's) with its body (`shove`); a clip of 293 or before no longer reads. A car's windows stop a dummy again after the car was out of his world for a while, and a service vehicle's body is solid to him.
 * 295: a clip also carries a lamp a blow, a ball or a shot puts out and a mirror it snaps off (`POKE.fitting`), and the dent or the hole one leaves in a car's paint (`POKE.dint`), which its keyframes' wreck sections hold too, and where on a pane its cracks start; a wheel that spins past the road is stopped by the brakes and slowed by the engine, and its spin takes the sideways grip by its part of the whole slide only; a tyre knocks the props and bends or breaks the posts it rolls over, a post feels a car by its class's kerb weight, and a monster truck's tyre meets a pole between its edges; a shot meets whoever is drawn on the triangles that draw her, body or not, and strikes her at that point instead of launching her whole; a clip lists the wakes of a wreck beside something that moves as spells of steps, however many (a clip with over 1,024 wakes did not open); a clip of 294 or before no longer reads.
 * A saved clip also records `NET_VERSION` (its snapshots' layout).
 */
const REPLAY_VERSION = 295;
/** Bounds a decoder enforces (a clip is ≤ 13 s at ≤ 300 steps/s, ≤ 15 keyframes). */
const MAX_STEPS = 8192;
const MAX_KEYS = 64;
const SAVE_MAGIC = 0x4c484353; // "SCHL"
const utf8 = (s: string): number => Math.min(255, new TextEncoder().encode(s).length);

/** A clip's ejection record: its step (u32), whether the scope owns it (u8), then `writeEjection`'s 2 + 22 × 4 bytes. */
const EJECTION_BYTES = 4 + 1 + 2 + 22 * 4;
/** A clip's knocked prop: its step (u32) and the prop (u16). */
const KNOCK_BYTES = 4 + 2;
/** A clip's stir: its step (u32), the car (u8) and the slice (u8). */
const STIR_BYTES = 4 + 1 + 1 + 2;
/** A clip's part stir: its step (u32), the car (u8), the body (u8), the slice (u8) and the slice count (u16). */
const PART_STIR_BYTES = 4 + 1 + 1 + 1 + 2;

/** `stirs` (in step order) as spells: a sleeper beside something that moves is woken anew in every step, so each run of steps with the same slice is one entry, in the order they begin; those past `MAX_STIR_SPELLS` are dropped. */
function stirSpells(stirs: readonly ClipStir[]): (ClipStir & { steps: number })[] {
  const out: (ClipStir & { steps: number })[] = [];
  const open = new Map<number, ClipStir & { steps: number }>();
  for (const { step, car, slice } of stirs) {
    const run = open.get(car);
    if (run !== undefined && run.slice === slice && run.step + run.steps === step) {
      run.steps++;
      continue;
    }
    const begun = { step, car, slice, steps: 1 };
    open.set(car, begun);
    out.push(begun);
  }
  return out.slice(0, MAX_STIR_SPELLS);
}
/** A clip's strike: its step (u32), the car (u8), the guard (u8: 255 for the VIP, -1), 11 x f32 (position, facing, velocity, spin) and whether a loose part struck (u8). */
const STRIKE_BYTES = 4 + 1 + 1 + 11 * 4 + 1;
/** A clip's part hit: its step (u32), the car (u8), the part (u8), the energy (f32) and the push (3 x f32). */
const PART_HIT_BYTES = 4 + 1 + 1 + 4 + 3 * 4;
/** A clip's squad decision: its step (u32), kind, and its three operands (u8 each). */
const SQUAD_EVENT_BYTES = 4 + 4;
/** A clip's VIP change: its step (u32) and the car (u8). */
const VIP_EVENT_BYTES = 4 + 1;
/** A clip's scope hit: its time (f64), position (3 x f32) and cars (2 x u8). */
const HIT_BYTES = 8 + 4 + 4 + 4 + 2;

/** A change of the ground's grip: its step (u32) and the grip (f64). */
const SLICK_BYTES = 4 + 8;

/** A clip's poke: its step (u32), the car and the kind (u8 each), then its three numbers (f64). */
const POKE_BYTES = 4 + 1 + 1 + 3 * 8;

/** One lone step on the wire: its step (u16) and its mask (u32). */
const LONE_BYTES = 6;

/** The steps of `c` that ran lone cars. */
function loneSteps(c: HighlightClip): number {
  let n = 0;
  for (const m of c.lone) if (m !== 0) n++;
  return n;
}

/** Exact encoded size of `clip` (`writeClip`). */
export function clipBytes(c: HighlightClip): number {
  const nc = c.cars.length;
  let n = 1 + utf8(c.trackId) + 93 + 8 + 2 + c.slicks.length * SLICK_BYTES + 2 + c.pokes.length * POKE_BYTES + (c.epicenter ? c.epicenter.length * 8 : 0) + c.cars.reduce((a, car) => a + 4 + utf8(car.name), 0);
  n += 4 + c.h.length * (8 + nc * INPUT_BYTES) + 2 + 2 + loneSteps(c) * LONE_BYTES;
  for (const k of c.keys) n += 12 + k.length;
  const squad = c.squad ? 1 + c.squad.state.length * 4 + 2 + c.squad.events.length * SQUAD_EVENT_BYTES : 1;
  const vip = 2 + c.vip.events.length * VIP_EVENT_BYTES;
  return n + 1 + c.ejections.length * EJECTION_BYTES + 2 + c.knocks.length * KNOCK_BYTES + 2 + stirSpells(c.stirs).length * STIR_BYTES + 2 + c.partStirs.length * PART_STIR_BYTES + 2 + c.partHits.length * PART_HIT_BYTES + 1 + c.strikes.length * STRIKE_BYTES + squad + vip + 1 + c.hits.length * HIT_BYTES;
}

export function writeClip(w: Writer, c: HighlightClip): void {
  w.str(c.trackId);
  w.f32(c.score);
  w.u16(c.impacts);
  w.u8(c.kills);
  w.u8(Math.min(255, c.ejects));
  w.u8(c.hit);
  w.f32(c.peakKph);
  w.f32(c.hitKph);
  w.f32(c.deform);
  w.f64(c.t0);
  w.f64(c.firstImpact);
  w.u32(c.firstStep);
  w.f64(c.lastImpact);
  w.f32(c.x);
  w.f32(c.z);
  w.u8(c.focus);
  w.u8(c.firstA);
  w.u8(c.firstB < 0 ? 255 : c.firstB);
  w.f64(c.realism);
  w.u8(WEATHER_CHOICES.indexOf(c.weather));
  w.u8(c.bleed ? 1 : 0);
  w.f64(c.squash);
  w.f64(c.buckle);
  w.u8(c.deformMode === "lattice" ? 1 : 0);
  w.u8(c.epicenter ? c.epicenter.length : 0);
  if (c.epicenter) for (const v of c.epicenter) w.f64(v);
  w.u32(c.look);
  w.u8(c.cars.length);
  for (const car of c.cars) {
    w.u8(car.slot);
    w.u8(CAR_STYLE_IDS.indexOf(car.style));
    w.u8(VEHICLE_CLASS_IDS.indexOf(car.cls));
    w.str(car.name);
  }
  w.u32(c.h.length);
  // Each step's dt as the recorder's ring holds it (float32): whole microseconds moved a 2 x 20 m/s head-on's wreck 8 mm and its crush 10 mm.
  for (const h of c.h) w.f32(h);
  for (const s of c.shape) w.u32(s);
  w.u16(loneSteps(c));
  for (let s = 0; s < c.lone.length; s++) {
    if (c.lone[s] === 0) continue;
    w.u16(s);
    w.u32(c.lone[s]!);
  }
  w.bytes.set(c.inputs, w.off);
  w.off += c.inputs.length;
  w.u16(c.keys.length);
  for (let k = 0; k < c.keys.length; k++) {
    w.u32(c.keyStep[k]!);
    w.u32(c.keyCars[k]!);
    w.u32(c.keys[k]!.length);
    w.bytes.set(c.keys[k]!, w.off);
    w.off += c.keys[k]!.length;
  }
  w.u8(c.ejections.length);
  for (const x of c.ejections) {
    w.u32(x.step);
    w.u8(x.own ? 1 : 0);
    writeEjection(w, x.e);
  }
  w.u16(c.knocks.length);
  for (const x of c.knocks) {
    w.u32(x.step);
    w.u16(x.prop);
  }
  const spells = stirSpells(c.stirs);
  w.u16(spells.length);
  for (const x of spells) {
    w.u32(x.step);
    w.u8(x.car);
    w.u8(x.slice);
    w.u16(x.steps);
  }
  w.u16(c.partStirs.length);
  for (const x of c.partStirs) {
    w.u32(x.step);
    w.u8(x.car);
    w.u8(x.body);
    w.u8(x.slice);
    w.u16(x.slices);
  }
  w.u16(c.partHits.length);
  for (const x of c.partHits) {
    w.u32(x.step);
    w.u8(x.car);
    w.u8(x.part);
    w.f32(x.energy);
    w.f32(x.px);
    w.f32(x.py);
    w.f32(x.pz);
  }
  w.f64(c.slick);
  w.u16(c.slicks.length);
  for (const x of c.slicks) {
    w.u32(x.step);
    w.f64(x.slick);
  }
  w.u16(c.pokes.length);
  for (const x of c.pokes) {
    w.u32(x.step);
    w.u8(x.car);
    w.u8(x.kind);
    w.f64(x.a);
    w.f64(x.b);
    w.f64(x.c);
  }
  w.u8(c.strikes.length);
  for (const x of c.strikes) {
    const s = x.s;
    w.u32(x.step);
    w.u8(s.car);
    w.u8(s.guard < 0 ? 255 : s.guard);
    w.f32(s.x);
    w.f32(s.y);
    w.f32(s.z);
    w.f32(s.faceX);
    w.f32(s.faceZ);
    w.f32(s.vx);
    w.f32(s.vy);
    w.f32(s.vz);
    w.f32(s.wx);
    w.f32(s.wy);
    w.f32(s.wz);
    w.u8(s.loose ? 1 : 0);
  }
  w.u8(c.squad ? (c.squad.state.length - 2) / 5 : 0);
  if (c.squad) {
    for (const v of c.squad.state) w.f32(v);
    w.u16(c.squad.events.length);
    for (const x of c.squad.events) {
      w.u32(x.step);
      w.u8(x.kind);
      w.u8(x.a);
      w.u8(x.b);
      w.u8(x.c);
    }
  }
  w.u8(c.vip.start);
  w.u8(c.vip.events.length);
  for (const x of c.vip.events) {
    w.u32(x.step);
    w.u8(x.car);
  }
  w.u8(c.hits.length);
  for (const x of c.hits) {
    w.f64(x.t);
    w.f32(x.x);
    w.f32(x.y);
    w.f32(x.z);
    w.u8(x.a);
    w.u8(x.b < 0 ? 255 : x.b);
  }
}

/**
 * One clip; throws RangeError on a truncated or out-of-range one (another build, a corrupt store, a hostile peer).
 * Every keyframe is decoded once against the cars' netplay layout `L` to check it.
 */
export function readClip(r: Reader, L: NetLayout): HighlightClip {
  const trackId = r.str();
  const score = r.fin32();
  const impacts = r.u16();
  const kills = r.u8();
  const ejects = r.u8();
  const hit = r.u8();
  const peakKph = r.fin32();
  const hitKph = r.fin32();
  const deform = r.fin32();
  const t0 = r.f64();
  const firstImpact = r.f64();
  const firstStep = r.u32();
  const lastImpact = r.f64();
  const x = r.fin32();
  const z = r.fin32();
  const focus = r.u8();
  const firstA = r.u8();
  const b = r.u8();
  const firstB = b === 255 ? -1 : b;
  const realism = r.f64();
  const weather = WEATHER_CHOICES[r.u8()];
  if (weather === undefined) throw new RangeError("clip weather");
  const bleed = r.u8() === 1;
  const squash = r.f64();
  const buckle = r.f64();
  if (!Number.isFinite(squash) || !Number.isFinite(buckle)) throw new RangeError("clip crumple");
  const deformMode = r.u8() === 1 ? "lattice" : "shape";
  let epicenter: number[] | null = null;
  const knobs = r.u8();
  if (knobs > EPICENTER_FIELDS) throw new RangeError("clip epicenter knobs");
  if (knobs > 0) {
    epicenter = Array.from({ length: knobs }, () => r.f64());
    if (!epicenter.every(Number.isFinite)) throw new RangeError("clip epicenter");
  }
  const look = r.u32();
  const nc = r.u8();
  if (nc < 1 || nc > MAX_NET_CARS || focus >= nc || firstA >= nc || firstB >= nc) throw new RangeError("clip cars");
  if (![t0, firstImpact, lastImpact, realism].every(Number.isFinite)) throw new RangeError("clip clock");
  const cars: ReelCar[] = [];
  for (let j = 0; j < nc; j++) {
    const slot = r.u8();
    const style = CAR_STYLE_IDS[r.u8()];
    const cls = VEHICLE_CLASS_IDS[r.u8()];
    const name = r.str();
    if (!style || !cls || slot >= MAX_NET_CARS) throw new RangeError("clip car");
    cars.push({ slot, style, cls, name });
  }
  const steps = r.u32();
  if (steps < 1 || steps > MAX_STEPS) throw new RangeError("clip steps");
  const h = new Float32Array(steps);
  for (let s = 0; s < steps; s++) {
    h[s] = r.fin32();
    if (!(h[s]! > 0)) throw new RangeError("clip dt");
  }
  // Each step's schedule (`World.shape`): 19 bits, the slice count − 1 and 2 bits of SAT passes per slice.
  const shape = new Uint32Array(steps);
  for (let s = 0; s < steps; s++) {
    shape[s] = r.u32();
    if (shape[s]! >>> 19 !== 0) throw new RangeError("clip step shape");
  }
  // The steps that ran lone cars (`World.loners`), each with its mask: bit j the clip's car j, so none above the clip's cars. A step in one slice and a step with none lone are left out.
  const lone = new Uint32Array(steps);
  const nl = r.u16();
  if (nl > steps) throw new RangeError("clip lone steps");
  for (let k = 0, last = -1; k < nl; k++) {
    const s = r.u16();
    const m = r.u32();
    if (s <= last || s >= steps || m === 0 || (nc < 32 && m >>> nc !== 0)) throw new RangeError("clip step lone cars");
    lone[s] = m;
    last = s;
  }
  const inputs = new Uint8Array(steps * nc * INPUT_BYTES);
  for (let i = 0; i < inputs.length; i++) inputs[i] = r.u8();
  const nk = r.u16();
  if (nk < 1 || nk > MAX_KEYS) throw new RangeError("clip keys");
  const keyStep = new Uint32Array(nk);
  const keyCars = new Uint32Array(nk);
  const keys: Uint8Array[] = [];
  const check = makeSnapshot();
  const kr = new Reader();
  const everyCar = 2 ** nc - 1;
  for (let k = 0; k < nk; k++) {
    keyStep[k] = r.u32();
    keyCars[k] = r.u32();
    if (keyStep[k]! >= steps || (k > 0 && keyStep[k]! <= keyStep[k - 1]!) || (k === 0 && keyStep[0] !== 0)) throw new RangeError("clip key step");
    // The first keyframe carries every clip car; a later one a nonempty subset.
    if (k === 0 ? keyCars[0] !== everyCar : keyCars[k] === 0 || keyCars[k]! > everyCar) throw new RangeError("clip key cars");
    const len = r.u32();
    if (r.off + len > r.length) throw new RangeError("clip key length");
    const key = new Uint8Array(len);
    for (let i = 0; i < len; i++) key[i] = r.u8();
    kr.reset(key);
    if (kr.u8() !== MSG.snapshot) throw new RangeError("clip key type");
    kr.off = 0;
    readSnapshot(kr, check, L);
    // Then the course's knocked props and leaning posts, and per car its flight block, course memory and solver state (`encodeKey`).
    readCourseKey(kr);
    const here = keyCars[k]!.toString(2).split("1").length - 1;
    let j = 0;
    for (; j < here && kr.off + FLIGHT * 8 + MEMORY * 8 + 2 <= len; j++) {
      kr.off += FLIGHT * 8;
      // The course memory (`RaceField.remember`): the road segment its projection hint is on (-1: none).
      const seg = kr.f64();
      if (!Number.isInteger(seg) || seg < -1) throw new RangeError("clip course memory");
      const n = kr.u16();
      kr.off += n * 8;
    }
    if (check.count !== here || j !== here || kr.off !== len) throw new RangeError("clip key cars");
    keys.push(key);
  }
  if (firstStep >= steps) throw new RangeError("clip first step");
  const ne = r.u8();
  const ejections: ClipEjection[] = [];
  for (let k = 0; k < ne; k++) {
    const step = r.u32();
    const own = r.u8() === 1;
    const e = blankEjection();
    readEjection(r, e);
    if (step >= steps || e.car >= nc || (k > 0 && step < ejections[k - 1]!.step)) throw new RangeError("clip ejection");
    ejections.push({ step, e, own });
  }
  const nkn = r.u16();
  if (nkn > MAX_KNOCKS) throw new RangeError("clip knocks");
  const knocks: ClipKnock[] = [];
  for (let k = 0; k < nkn; k++) {
    const step = r.u32();
    const prop = r.u16();
    if (step >= steps || (k > 0 && step < knocks[k - 1]!.step)) throw new RangeError("clip knock");
    knocks.push({ step, prop });
  }
  const nst = r.u16();
  if (nst > MAX_STIR_SPELLS) throw new RangeError("clip stirs");
  const stirs: ClipStir[] = [];
  for (let k = 0, before = 0; k < nst; k++) {
    const step = r.u32();
    const car = r.u8();
    const slice = r.u8();
    const spell = r.u16();
    // A car is woken at most once a step: a clip that lists more is damaged.
    if (step < before || spell === 0 || step + spell > steps || car >= nc || slice >= 8 || stirs.length + spell > steps * nc) throw new RangeError("clip stir");
    before = step;
    for (let j = 0; j < spell; j++) stirs.push({ step: step + j, car, slice });
  }
  stirs.sort((a, b) => a.step - b.step || a.car - b.car);
  const nps = r.u16();
  if (nps > MAX_PART_STIRS) throw new RangeError("clip part stirs");
  const partStirs: ClipPartStir[] = [];
  for (let k = 0; k < nps; k++) {
    const step = r.u32();
    const car = r.u8();
    const body = r.u8();
    const slice = r.u8();
    const slices = r.u16();
    if (step >= steps || car >= nc || body >= LOOSE_BODIES || slice >= 8 || slices === 0 || (k > 0 && step < partStirs[k - 1]!.step)) throw new RangeError("clip part stir");
    partStirs.push({ step, car, body, slice, slices });
  }
  const nph = r.u16();
  if (nph > MAX_PART_HITS) throw new RangeError("clip part hits");
  const partHits: ClipPartHit[] = [];
  for (let k = 0; k < nph; k++) {
    const step = r.u32();
    const car = r.u8();
    const part = r.u8();
    const energy = r.fin32();
    const px = r.fin32();
    const py = r.fin32();
    const pz = r.fin32();
    if (step >= steps || car >= nc || part >= HIT_PARTS.length || energy < 0 || (k > 0 && step < partHits[k - 1]!.step)) throw new RangeError("clip part hit");
    partHits.push({ step, car, part, energy, px, py, pz });
  }
  const isGrip = (grip: number): boolean => grip > 0 && grip <= 1;
  const slick = r.f64();
  const nsl = r.u16();
  if (nsl > MAX_SLICKS || !isGrip(slick)) throw new RangeError("clip grip");
  const slicks: ClipSlick[] = [];
  for (let k = 0; k < nsl; k++) {
    const x = { step: r.u32(), slick: r.f64() };
    if (x.step >= steps || !isGrip(x.slick) || (k > 0 && x.step < slicks[k - 1]!.step)) throw new RangeError("clip grip change");
    slicks.push(x);
  }
  const npk = r.u16();
  if (npk > MAX_POKES) throw new RangeError("clip pokes");
  const pokes: ClipPoke[] = [];
  for (let k = 0; k < npk; k++) {
    const x = { step: r.u32(), car: r.u8(), kind: r.u8(), a: r.f64(), b: r.f64(), c: r.f64() };
    if (x.step >= steps || x.car >= nc || x.kind > POKE.dint || !Number.isFinite(x.a + x.b + x.c) || (k > 0 && x.step < pokes[k - 1]!.step)) throw new RangeError("clip poke");
    pokes.push(x);
  }
  const nsk = r.u8();
  if (nsk > MAX_STRIKES) throw new RangeError("clip strikes");
  const strikes: ClipStrike[] = [];
  for (let k = 0; k < nsk; k++) {
    const step = r.u32();
    const s = blankStrike();
    s.car = r.u8();
    const guard = r.u8();
    s.guard = guard === 255 ? -1 : guard;
    s.x = r.fin32();
    s.y = r.fin32();
    s.z = r.fin32();
    s.faceX = r.fin32();
    s.faceZ = r.fin32();
    s.vx = r.fin32();
    s.vy = r.fin32();
    s.vz = r.fin32();
    s.wx = r.fin32();
    s.wy = r.fin32();
    s.wz = r.fin32();
    s.loose = r.u8() === 1;
    if (step >= steps || s.car >= nc || (k > 0 && step < strikes[k - 1]!.step)) throw new RangeError("clip strike");
    strikes.push({ step, s });
  }
  const squad = readSquad(r, steps, nc);
  const vip = readVip(r, steps, nc);
  const nh = r.u8();
  if (nh > MAX_HITS) throw new RangeError("clip hits");
  const hits: ClipHit[] = [];
  for (let k = 0; k < nh; k++) {
    const t = r.f64();
    const hx = r.fin32();
    const hy = r.fin32();
    const hz = r.fin32();
    const a = r.u8();
    const hb = r.u8();
    const b = hb === 255 ? -1 : hb;
    if (!Number.isFinite(t) || a >= nc || b >= nc || (k > 0 && t < hits[k - 1]!.t)) throw new RangeError("clip hit");
    hits.push({ t, x: hx, y: hy, z: hz, a, b });
  }
  return { trackId, score, impacts, kills, ejects, hit, ejections, knocks, stirs, partStirs, partHits, slick, slicks, pokes, strikes, squad, vip, peakKph, hitKph, deform, hits, t0, firstImpact, lastImpact, firstStep, x, z, focus, firstA, firstB, realism, weather, bleed, squash, buckle, deformMode, epicenter, look, cars, h, shape, lone, inputs, keyStep, keyCars, keys };
}

/** A clip's squad block (`squadBytes`); throws RangeError on one that names a guard, a car or a step the clip has not. */
function readSquad(r: Reader, steps: number, nc: number): ClipSquad | null {
  const guards = r.u8();
  if (guards === 0) return null;
  if (guards > MAX_SQUAD) throw new RangeError("clip squad");
  const state = new Float32Array(squadStateLength(guards));
  for (let k = 0; k < state.length; k++) state[k] = r.fin32();
  const carCode = (v: number): boolean => v === CLIP_NO_CAR || v === CLIP_OUT_CAR || v < nc;
  if (!carCode(state[1]!)) throw new RangeError("clip squad state");
  for (let g = 0; g < guards; g++) if (!Number.isInteger(state[2 + 5 * g]!) || state[2 + 5 * g]! < 0 || state[2 + 5 * g]! > GUARD_DOWN) throw new RangeError("clip squad state");
  const n = r.u16();
  if (n > MAX_SQUAD_EVENTS) throw new RangeError("clip squad events");
  const events: ClipSquad["events"] = [];
  for (let k = 0; k < n; k++) {
    const step = r.u32();
    const kind = r.u8();
    const a = r.u8();
    const b = r.u8();
    const c = r.u8();
    const ok =
      (kind === SQUAD_ALARM && a <= 1) || (kind === SQUAD_TARGET && carCode(a)) || (kind === SQUAD_SHOT && a < guards && b < nc && c <= 1) || (kind === SQUAD_DOWN && a < guards);
    if (!ok || step >= steps || (k > 0 && step < events[k - 1]!.step)) throw new RangeError("clip squad event");
    events.push({ step, kind, a, b, c });
  }
  return { state, events };
}

/** A clip's VIP block (`VIP_EVENT_BYTES` an event); throws RangeError on one that names a car or a step the clip has not. */
function readVip(r: Reader, steps: number, nc: number): ClipVip {
  const carCode = (v: number): boolean => v === CLIP_NO_CAR || v < nc;
  const start = r.u8();
  const n = r.u8();
  if (!carCode(start)) throw new RangeError("clip vip");
  if (n > MAX_VIP_EVENTS) throw new RangeError("clip vip events");
  const events: ClipVip["events"] = [];
  for (let k = 0; k < n; k++) {
    const step = r.u32();
    const car = r.u8();
    if (!carCode(car) || step >= steps || (k > 0 && step < events[k - 1]!.step)) throw new RangeError("clip vip event");
    events.push({ step, car });
  }
  return { start, events };
}

/** A decoder never inflates past this (a hostile peer's or a corrupt store's deflate bomb): the recorder keeps a reel of clips under it (`CrashRecorder`). */
export const INFLATE_MAX = 6 << 20;

/** `clips` less the lowest scored ones that a reel of them has no room for (`INFLATE_MAX`): a peer refuses a reel that is too big whole. */
export function fitClips(clips: readonly HighlightClip[]): HighlightClip[] {
  const best = [...clips].sort((a, b) => b.score - a.score);
  const kept = new Set<HighlightClip>();
  let bytes = 1;
  for (const clip of best) {
    const size = clipBytes(clip);
    if (bytes + size > INFLATE_MAX) continue;
    bytes += size;
    kept.add(clip);
  }
  return clips.filter((clip) => kept.has(clip));
}

function clipsBytes(clips: readonly HighlightClip[]): Uint8Array<ArrayBuffer> {
  const w = new Writer(1 + clips.reduce((n, c) => n + clipBytes(c), 0));
  w.u8(clips.length);
  for (const c of clips) writeClip(w, c);
  return w.done();
}

/**
 * The reel as one message (`messageParts` frames it for the wire): `MSG.reel`, seed (u32), the host-clock second every
 * peer starts the reel at (f64), then every clip deflated. The host plays the clips it sent, so every peer shows the same ones.
 */
export async function packReel(reel: Reel, startAt: number): Promise<Uint8Array<ArrayBuffer>> {
  const body = await deflate(clipsBytes(reel.clips));
  const w = new Writer(13 + body.length);
  w.u8(MSG.reel);
  w.u32(reel.seed);
  w.f64(startAt);
  w.bytes.set(body, w.off);
  w.off += body.length;
  return w.done();
}

/** A `MSG.reel`; RangeError on a malformed one. */
export async function unpackReel(data: Uint8Array, L: NetLayout): Promise<{ reel: Reel; startAt: number }> {
  const r = new Reader().reset(data);
  if (r.u8() !== MSG.reel) throw new RangeError("not a reel");
  const seed = r.u32();
  const startAt = r.f64();
  if (!Number.isFinite(startAt)) throw new RangeError("reel clock");
  const body = r.reset(await inflate(data.subarray(13), INFLATE_MAX));
  const n = body.u8();
  const clips: HighlightClip[] = [];
  for (let k = 0; k < n; k++) clips.push(readClip(body, L));
  return { reel: { seed, clips }, startAt };
}

/**
 * A `MSG.reel` decoded and handed to `play`, its start (host clock) moved onto this browser's clock by `offset`. Decoding is
 * async: `current` says the session is still the one the message came from, else it is dropped; a malformed one plays nothing.
 */
export async function playHostReel(data: Uint8Array, L: NetLayout, offset: number, play: (reel: Reel, startAt: number) => void, current: () => boolean): Promise<void> {
  let heard: { reel: Reel; startAt: number };
  try {
    heard = await unpackReel(data, L);
  } catch (err) {
    console.warn("Crush Stream: the host's reel could not be read", err);
    return;
  }
  if (current()) play(heard.reel, heard.startAt + offset);
}

/** A clip for `localStorage`: magic, `REPLAY_VERSION`, `NET_VERSION`, the sim fingerprint, then the clip deflated; base64. */
export async function encodeSaved(c: HighlightClip): Promise<string> {
  const w = new Writer(clipBytes(c));
  writeClip(w, c);
  const body = await deflate(w.done());
  const out = new Writer(11 + body.length);
  out.u32(SAVE_MAGIC);
  out.u16(REPLAY_VERSION);
  out.u8(NET_VERSION);
  out.u32(simFingerprint());
  out.bytes.set(body, out.off);
  out.off += body.length;
  return base64Of(out.done());
}

/** A saved clip's 11-byte header against this build: "version" (another clip or keyframe layout, or another sim build), "corrupt" (not a clip), null (this build's). */
function checkHeader(r: Reader): "version" | "corrupt" | null {
  if (r.u32() !== SAVE_MAGIC) return "corrupt";
  return r.u16() !== REPLAY_VERSION || r.u8() !== NET_VERSION || r.u32() !== simFingerprint() ? "version" : null;
}

/**
 * Whether this build can replay saved clip `text`, from its header alone (the first 12 bytes: no inflate, so listing many stays cheap).
 * A clip whose body is damaged under a good header passes here and is "corrupt" in `decodeSaved`.
 */
export function savedPlayable(text: string): boolean {
  try {
    return checkHeader(new Reader().reset(Uint8Array.from(atob(text.slice(0, 16)), (c) => c.charCodeAt(0)))) === null;
  } catch {
    return false;
  }
}

/** A saved clip, or why it cannot replay here (`checkHeader`'s "version" or "corrupt"). */
export async function decodeSaved(text: string, L: NetLayout): Promise<HighlightClip | "version" | "corrupt"> {
  let bin: string;
  try {
    bin = atob(text);
  } catch {
    return "corrupt";
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const r = new Reader().reset(bytes);
  try {
    const bad = checkHeader(r);
    if (bad) return bad;
    return readClip(r.reset(await inflate(bytes.subarray(11), INFLATE_MAX)), L);
  } catch (e) {
    if (e instanceof RangeError) return "corrupt";
    throw e;
  }
}
