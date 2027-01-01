import { z } from "zod";
import type { DriveInput } from "../vehicle/car-drive.ts";
import { EXIT_PANES, type PartNetState } from "../vehicle/car-core.ts";
import { GLASS_NAMES } from "../vehicle/car-glass.ts";
import { HIT_BYTES, HIT_MAX } from "../vehicle/paint-hits.ts";
import { SCRAPE_MAX, STROKE_BYTES } from "../vehicle/paint-scrapes.ts";
import type { DerbyBoardRow, DerbyDecided } from "../match/derby.ts";
import type { RaceSnapshot } from "../match/types.ts";
import type { DeformNetState } from "../deform/streamed-deform.ts";
import { FACES } from "../deform/load-crush.ts";
import type { Ejection } from "../vehicle/ejection.ts";
import { ROOM_MAX } from "../../lib/multiplayer/rooms.ts";
import { detSin, detCos, detAtan2 } from "../kernel/physics-core.js";

/**
 * Binary netplay messages (docs/MULTIPLAYER.md). Little-endian, quantized to i16 steps that keep
 * every mesh and hull point well inside 1 mm of the host's.
 */
/**
 * `race`: the host's race state as UTF-8 JSON after the type byte (`NetPlay.sendRace`); `derby`: `writeDerby`;
 * `hold`: a hidden host's heartbeat (its tab cannot render, so nothing else comes); `hello`: type,
 * `NET_VERSION`, the player's name (`Writer.str`; the host cleans it, `cleanName`); `reel`: the end-of-race
 * highlight reel (`reel-codec.ts`; the message itself is `MSG.reel`, but on the wire it travels as `reelPart` frames,
 * `message-parts.ts`), sent once, reliably; `eject`: a driver was thrown out (`writeEject`), reliably; `look`: a player's car and
 * driver look with their spray paint (`look-codec.ts`), once per player, reliably; `roster`: the host's peer-to-car table for
 * proximity voice (`roster-codec.ts`), to every guest, reliably, when a seat changes and with every keyframe; `crowd`: the open world's crowd clock and event log (`crowd-codec.ts`), to every guest, reliably, with every keyframe and when an event is added;
 * `act`: a guest on foot did something the host decides (a punch, a shot, getting in or out, taking a bin or letting go of it; `act-codec.ts`), to the host, reliably, 17 bytes or 26; `seats`: who sits where (`seats-codec.ts`), to every guest, reliably, on every change and with every keyframe, and to the guest whose act was refused;
 * `city`: a guest's bare type byte asks the host for his open-world city, and the host answers with it (`city-snapshot.ts`), deflated and in `message-parts.ts` frames (`city-wire.ts`), both reliably;
 * `props`: which of the course's props are knocked off their spots, which posts lean, and who carries which bin or where it lies (`props-link.ts`), to every guest, reliably, when one changes and for 10 s after a guest joined with every keyframe;
 * `bodies`: the people the host decides about (civilians, players, foot cops, medics; `body-codec.ts`, `body-wire.ts`), to every guest with every second snapshot (15 Hz), always, empty or not, so a silent link is a down link; `foot`: a guest's own player on foot (`body-codec.ts`, `body-wire.ts`), to the host with every second input packet (15 Hz), 35 bytes.
 */
export const MSG = { snapshot: 1, input: 2, hello: 3, assign: 4, race: 5, derby: 6, hold: 7, reel: 8, eject: 9, reelPart: 10, look: 11, roster: 12, crowd: 13, bodies: 14, foot: 15, act: 16, seats: 17, props: 18, city: 19 } as const;

/**
 * Wire format version, carried by hello and assign: peers on different builds (an auto-deploy mid-session)
 * refuse each other instead of misreading snapshots. Bump on any change to a message layout.
 * 3: hello carries the player's name.
 * 4: 9 part slots per car (the police light bar; was 8), the "police" body style and class indices.
 * 5: `MSG.reel`, the highlight reel.
 * 6: 15 part slots per car (six body panels, quarters and arch flares; was 9).
 `MSG.race` carries the race's driver-look seed (`look`); a reel clip carries it too.
 a snapshot car's flags byte carries `driverOut` (bits 5-6), and `MSG.eject`; a reel clip carries its ejections.
 the keyframe's `simState` carries each face's load crush depth and baked depth (9); a load-crushed car rides the wreck section (`crashed`).
 10: `MSG.reelPart`: the reel travels in frames under the relay's message cap, so no clip drops for size.
 11: a reel clip carries the world's step schedule, each keyframe the course's wall memory and knocked props, and the
 keyframe's `simState` drops two doubles (the wreck's fitted yaw rate).
 12: a reel clip carries per-key car masks and a knocks list (no fine block), and a keyframe's car section carries its
 parts state, cage corners and sensor positions.
 13: a reel clip carries the count of cars its cluster hit (`hit`, a byte after `ejects`).
 14: `MSG.input` flags gain bit 8 (hold reset) and a race snapshot's car record carries its safe reset spot (`safe`).
 15: a reel clip carries `hitKph` and `deform` (f32), a hits list (t f64, x/y/z f32, cars a/b u8) and an `own` byte per
ejection.
16: a snapshot car carries its boost meter (a byte after the body byte: 0-254, 255 for a car with no nitrous), and `MSG.input`
carries the peer's own meter (a sixth byte), so every browser shows any viewed car's bottle as its driver keeps it.
17: a reel keyframe's course memory is 1 double, not 4 (race walls are solid colliders).
18: MSG.look (11) carries a player's car and driver colour picks and their two spray bitmaps, sent once at seating.
19: Stage 1 of the one-motion-path physics: a reel's keyframes and a snapshot's cars carry the trajectories of the one rigid step (derived rest and wreck contact; debris poses on one ground law), so peers on 18 would replay and mirror them differently.
20: Stage 2 of the one-motion-path physics: a loose part's world pose is no longer on the wire (torn parts are rigid bodies each player's own world steps, `stepLoose`), a snapshot's parts are their flags and hinge values alone, so peers on 19 would read a different layout.
21: `MSG.roster` (12): the host's table of which peer drives which car, so voice finds each peer's range; peers on 20 would drop it.
22: co-op: a race snapshot carries the survival run (`survival`: bust time, pack count and wrecked), the campaign table and its standings flag, and a race HUD the team result, so peers on 21 would not follow a shared Survival run or campaign.
23: the Havana lobby: `MSG.roster` entries carry each player's cleaned name (after the peer id), `MSG.input` flags gain bit 16 (`INPUT_RESET`: put my car back at a lobby spawn, repaired) and a race message carries the lobby's start gate (`gate`: players needed, game the Go switch starts), so peers on 22 would misread the roster and ignore the gate.
24: a Survival race snapshot's pack carries `cause` (why the run ended for the host's car), so every peer's result card reads the host's, and peers on 23 would show their own.
25: a car's snapshot record carries its wheelspin byte after the meter, so a 24 peer would read the pose one byte early.
26: one hosting flow for every game: the lobby's game kinds gain "campaign" (the host's course playlist rides the start gate, `gate.playlist`, with the course Go starts, `gate.course`), a race message carries the seconds left before a campaign moves on from its results (`next`), and public rooms of all four games are named `pub-<kind>-v<N>-…`; peers on 25 would refuse the gate of a campaign lobby and show no between-rounds clock.
27: `MSG.race` carries its cars as a shape header (`{ cols, rows }`, not an array of objects), its fractions to the millimetre, and is sent only when its state changed (`raceKey`) and with each keyframe; a client runs the race clock on between messages, so peers on 26 would read no cars and a clock that jumps.
28: a reel's clips (`MSG.reel`) carry each step's lone cars after the step schedule (`HighlightClip.lone`, REPLAY 110), so peers on 27 would misread a host's clip.
29: a reel's clips carry the epicenter activation they ran with (a flag byte, then its knobs' values when on: REPLAY 112 and 113), so peers on 28 would misread a host's clip.
30: a clip's epicenter byte is the count of knob values that follow, not a flag (REPLAY 114), so peers on 29 would misread a host's clip that ran with the activation on.
31: a clip's keyframes carry each wreck's epicenter freeze (nine more solver doubles, REPLAY 117), so peers on 30 would misread a host's clip.
32: a clip's keyframes carry a sleeper's sleep spot (REPLAY 128), each torn part's flight box (REPLAY 130) and each drawn wheel's turn and rate (REPLAY 131), so peers on 31 would misread a host's clip.
33: a `MSG.look` spray bitmap may carry its own inks (header bit 2, then ink and r, g, b for each colour the player picked off the presets), so peers on 32 would refuse a look sprayed in a colour of the player's own.
34: a `MSG.look` spray bitmap is 256 x 256 texels (it was 128 x 128), so peers on 33 would refuse every look.
35: a clip's keyframes carry each mass's skin fit rest (REPLAY 142), so peers on 34 would misread a host's clip.
36: a clip's keyframes carry each wreck's solid hold of its last slice (two more solver doubles, REPLAY 146), so peers on 35 would misread a host's clip.
37: a clip's keyframes carry each loose body's rest time (one more number per torn part or popped wheel, REPLAY 155), so peers on 36 would misread a host's clip.
38: a car's body style may be the monster's own (`CAR_STYLE_IDS` appends `monster`) and its class the hatch or the SUV (`VEHICLE_CLASS_IDS` appends `hatch`, `suv`), and the trunk slot's two floats carry its lid's swing and latch (REPLAY 159), so peers on 37 would misread those cars' body, class and lid.
39: a snapshot car's flags byte carries `dented` (bit 7: a face carries a load crush) and its wreck section carries each face's load crush and baked depth (`DeformNetState.crush`, `crushBaked`: 10 i16 after the engine travels), sent for a dented car under the crash's depth too (`SPRING_YIELD`), so peers on 38 would misread the wreck section and show such a dent as none (REPLAY 159).
40: the hood slot's two floats carry its swing and latch, as the trunk slot's do, and a clip's keyframes carry the door-swing sample's vertical velocity and drive (two more part-state doubles), so peers on 39 would misread a host's hood and clips.
41: a clip's keyframe flight block no longer carries the side-hit fuel cut's seconds (`stalledS`, one double fewer), so peers on 40 would misread a host's clip.
42: a wreck section ends with the car's paint scratch strokes (a count byte, then 6 bytes a stroke), and a snapshot car's flags byte bit 7 is `marked` (a load crush or scratched paint), so a car with only scratches rides the wreck section; peers on 41 would misread the wreck section.
43: `MSG.crowd` (13) carries the open world's seed, clock and event log, and the lobby's game kinds gain "openworld" (a lobby that stays open on the city's course), so peers on 42 would drop the crowd message and refuse a start gate of that kind.
44: the crowd's event log carries kinds 2-6 (crime, bust, push, fight and the pusher's alongside triple) and a peer's brain acts on them (moods, fights, busts, venue and seat choice, drives), so a peer on 43 would compute a different city from the same log.
45: the crowd's event log carries kinds 7, 8 and 9 (a player's shove names his bearing in a walker triple after its push or fight; the police's jaywalk arrest; a car knocking down a foot cop), the brain turns a pushed civilian on the player and holds a jaywalker, and a bust of someone not wanted no longer lets them back on the street early; the open world's street furniture is drawn-only kit pieces (the bus shelter keeps a solid back panel) and the park gains a solid plaza (bench rings and statue) and every lamp station an acorn lamp (a multi-circle collider), so the course's solids differ; a peer on 44 would compute a different city from the same log.
46: the open world's society makes trips of three blocks or more by car (a resident walks to a household car, gets in, is not seen on the road, gets out where it parks and walks in), the brain's rows carry the car's trip and the leg's drive fields, and the commuter feed lists cars only on the road, so a peer on 45 would compute a different city from the same log.
47: the crowd's event log carries kinds 10 and 11 (an ambulance call for someone run down, a danger at a street node), and the brain makes people out in the street flinch, look on, go in and phone, so a peer on 46 would compute a different city from the same log.
48: the open world's bollards, hydrants, parking meters, street-name and bus-stop signs are solid posts, so a peer on 47 would drive through what this one hits.
49: the open world's park hoop fences are knockable sections (firm under 3 m/s closing, knocked above), so a peer on 48 would drive through what this one hits.
50: the open world's signal poles are solid (one post per approach, where the lights draw them), so a peer on 49 would drive through what this one hits.
51: the open world's litter bins, park benches, bike racks and a new news-box prefab are knockable (firm under their knock speed), and the park pavilion is solid, so a peer on 50 would drive through what this one hits (and PREFAB ids grew by one).
52: the open world's hydrant is four circles (outlets, barrel, bonnet, cap) instead of one wide one; a car driving by is no hazard and how a person reacts follows a hidden neuroticism of their look (whether, when, how far, for how long); a walk's mood no longer erases a held one; a chased driver flees; so a peer on 51 would meet a different post and compute a different city from the same log.
53: the open world's interior envelope walls stand 17.3 m (the tallest lot) instead of 12 m, so a peer on 52 would meet different solids.
54: venues with a counter give customers without a seat their own standing spots and clerks their own spots (the row's seat field), and someone with no spot is not drawn inside, so a peer on 53 would place people differently.
55: the host logs each change of the open world's ambulance as a crowd event (`EVENT_KIND.ambulanceStage`), which a client reads to show the medics, so a peer on 54 would never see them.
56: open-world walkers wait for the walk signal at crossings and run to the kerb from danger (RESIDENT_INT grew, the crowd init carries `signals`), a push by a car logs `EVENT_KIND.car` with the bearing to it, mug hours moved and an ambulance is called only by someone in sight, so a peer on 55 would plan different legs.
57: the midnight radio's static annoys its hearers for 3 game hours, not 18, so they no longer go drinking to forget the next evening; a peer on 56 would plan different legs.
58: open-world custody is held in the police station (not at home) and a resident let out walks home from it; bust and jaywalk events are raised at the station door, so a peer on 57 would place the held and plan different legs.
59: the open world's desktop field has three more sim cars (each foot cop's own patrol car: PATROL_CARS 5, MOVER_CARS 15), so a peer on 58 would build a different field.
60: the host logs an arrested resident boarding and leaving a patrol car (`EVENT_KIND.arrestRide`, `arrestAlight`), which a client reads to seat and unseat the pair, so an older peer would walk them to the station.
61: fights can end in a knock-out: a seeded blow count (`STREAM.punch`), a knock that names its striker (an `alongside` triple after its push) and a knocked fighter's partner released, so a peer on 60 would compute a different city from the same log.
62: a customer is inside a place only within its hours (her stay ends as it shuts, staggered by her number; a walk that reaches it shut has no stay; one still there when it shuts walks home), the bodega is open to midnight, and two civilians fighting on a walk stand along it (each one's own spot and facing in her row), so a peer on 61 would plan and place differently.
63: a customer never takes a seat in a flat over a shop (one higher than its counter's top), another round where she is keeps her seat, a leg from outside a door (found shut, or stood out at) is flagged (`FLAG.fromOutside`), a customer who finds every spot taken stays only to buy and is not kept in the full room, and a leg or a stay outside out of a room with an aisle starts once she has walked from her spot to the door at her pace (`RESIDENT_INT.leftSpot`, allowed for in appointments, and while she walks out she is at that place), so a peer on 62 would seat, time and draw her differently.
64: the open world's cats and dogs are shown (walking their legs, resting at their place's door) and a car runs one down by the host's hit rule (a knock in the log); staff keep their workplace's hours (shifts start inside them, a little before opening and after the close; staff of a closed-up place go home), a named resident's appointment walk is estimated with the hour's night fear as `planLeg` walks it, nobody heads for or waits at a place that will still be shut when they get there (a flyer round skips shut places), standing spots by a counter are searched clear of walls and furniture (`Place.standSpots`), and a walker's lateral offset is mitred through a corner (`cornerMiter`: her drawn spot, which contacts read), so a peer on 63 would separate, plan, time and seat residents differently and compute a different city from the same log.
65: the hook takes a suspect out of the police's hands and the host logs it (`EVENT_KIND.spared`, the resident), which every peer's law applies at that second, so a peer on 64 would keep her gripped, led or fleeing and compute a different arrest from the same log.
66: the host sends who its hook holds in `MSG.bodies` (14) at 15 Hz, each one's posture, cable bits, torso, velocity and facing, whom a guest stands a body for or draws as a figure, so a peer on 65 would draw her walking at her crowd spot while the host drags her.
67: a guest sends its player on foot (`MSG.foot`, 15) and the host relays every player on foot in `MSG.bodies`, struck when its car or shot takes him and roped when its hook holds him, so a peer on 66 would draw no walker, throw its own for cars it draws, and its crowd would walk through him.
68: `MSG.bodies` carries the host's cables, so a peer on 67 would draw none.
69: `MSG.bodies` carries the foot cops, the people in their hands and the medics as pose records and the people drawn by nobody, which a guest draws in place of its own law's, so a peer on 68 that joined late would draw its own arrests.
70: `MSG.bodies` carries everyone lying, getting up or thrown, so a peer on 69 would leave its own ragdolls where they fell and keep them after the host's are gone.
71: a guest's punches, shots, hook, and getting in and out of cars go to the host as `MSG.act` (16) and the host answers who sits where in `MSG.seats` (17); a cable in `MSG.bodies` names who fired it (22 bytes) and a player's record says a blow staggered him or that he holds a first hook end; the log gains `footChase` and `footArrest` naming the player. A peer on 70 would read the cables wrong and never see a guest act.
72: a shot's and a hook fire's `MSG.act` names what the guest's aim met (26 bytes: kind, index and the hit's offset from that thing), and the host re-aims at where it is now; a get-out act's `arg` names the door he climbs out by, which the host swings or refuses; a player's record in `MSG.bodies` and `MSG.foot` carries the weapon in his hand, his shot count and his shot's far end (7 bytes more), and the point of a held first hook end (6 more while he holds one); the open world's eight start places are two abreast back down the first street. A peer on 71 would read every frame of people and every on-foot message as malformed, send acts the host refuses for their length, and start its car where another's stands.
73: the society every peer computes changed, with no byte of the wire moved. A wreck makes everyone inside the place, or bound for it, decide at once, and its customers and staff go home; a named resident whose walk home would miss her next appointment waits at the shut door instead of inside; anyone on a stay in the street but a stoop sitter (waiting, loitering, a row, a fight, looking on, a call) holds no seat, standing spot or clerk's spot inside, and such a stay is no longer cut short when the room is full; the open-world map's aisles gain nodes to each clerk's spot behind the counter; and a stay's walks in and out take its time before the buying. A peer on 72 would compute a different city, with different walk lengths and drawn places, from the same log.
74: a street tree's collider is its trunk's post alone, no longer the conifer's crown steps (`streetTrunk`), so a car falling through the leaves meets nothing; a peer on 73 would predict a car caught on a crown the host's car passed through.
75: a stoop sitter whose stay is over 4.2 s walks from the door to her seat in its first 0.95 s and back to the door in its last 0.95 s, her sitting down and getting up moved inward by as much, where she was at the seat throughout; and someone standing at a rowhome's door (looking on, calling, talking, arguing, loitering) stands on its landing, 0.9 m up and held on the stone (`Stoops.keepOn`), where she stood at street height inside it, and someone who flinches on a rowhome door's spur, or fights on its stoop, stands on the tread under her; people standing at a rowhome's door spread 0.35 m either way of it, not 0.8 m; a passer who flinches beside a stoop stays clear of its steps; and a car's hit on a civilian or a foot cop is tested and thrown from the height they are drawn at; no byte of the wire moved. A peer on 74 would place them up to 1 m from where the host's shots and cars meet them.
76: people at the doors of the two places on rowhomes' roofs (the pigeon coop, the rooftop deck) stand on and walk down the house's stoop as at the house's own door (0.9 m up, spread 0.35 m), where they were at street height and pushed out past its foot, with no byte of the wire moved; a peer on 75 would place them up to 2.2 m out and 0.9 m below where the host's shots and cars meet them.
77: someone standing at a stoop's door, or flinching on its steps, whom a neighbour's push takes past the stone's side gives way down the steps until she is a body's width (0.6 m) from the neighbour, so a third person at one side of a door stands on the step below, where she was held on the landing inside the second; no byte of the wire moved. A peer on 76 would place her up to 0.64 m from where the host's shots and cars meet her.
78: a snapshot car's `marked` bit means it stands otherwise than as built (`carriesWreck`): crashed, load-crushed, scratched, or with a pane, lamp, door, lid, panel or mirror off its rest, and its wreck section rides then. No byte of the layout moved; a peer on 77 as host would never tell of a door swung, a window shot out or a mirror knocked off an otherwise whole car.
79: a post (a lamp, a signal, a hydrant, a parking meter, a street or bus stop sign, a bollard) leans and breaks under a car, and `MSG.props` (18) tells every guest which of the course's props are knocked off their spots and which posts lean; a peer on 78 would see the host's cars drive through posts that stand on his screen, and be stopped on foot by posts the host no longer has; and the open world's resting cats and dogs lie in six staggered spots at a door, so an older peer would draw them where the host does not hit them.
80: `MSG.foot` and a player's record in `MSG.bodies` say what he does on foot (on his way to a street seat, on it, petting an animal, buying at a counter) and at which, the host's says of a player that he hurt somebody lately, the arms byte has one more slot, a cup, a guest's hands reach for and let go of a bin (`MSG.act` 8 and 9), and `MSG.props` ends with the bins and news boxes off their spots: in whose hands, flying or at rest where; and the host answers each get-in and get-out with the act's number (`MSG.seats`); a peer on 79 would refuse them all.
 81: a snapshot car's body byte says in its top bit that nobody is in the car (`empty`; the class keeps three bits), so a guest is offered the cars he may take and no other; a peer on 80 would read a class no build has. And the bollards at the open world's block corners stand at the curb out of the walking lines (`BOLLARD_SPOTS`), up to 2.3 m from where they stood, so a car driven over the corner would meet them elsewhere on a peer on 80.
 82: a fight in the open world begins where the two are drawn and lets them go where they stand: whoever walked on comes back for it, holds her walk and goes on with it after (`fightBack`, `asideX`, `asideZ`, `asideTick` in a resident's row), one at a door steps out to it and back; under-16s start none, nor two who are not near each other. A peer on 81 would set both down at the nearest house's door, up to 25 m off, and compute another city from the same log. No clip records the crowd, so `REPLAY_VERSION` stays.
 83: someone walking by the side of a rowhome is not held at its front's line and let go 1.8 m on, one on a stoop's spur walks out to the sidewalk's line over its last metre, one whom a fight made late has half a minute, or her whole shorter stay, at the place she goes to, one who gets to a place with less time left before it shuts than the walk in takes finds it closed, one on a crossing runs back from a car only where she can still be over by her walk's end, and a step from the counter to a spot beside it goes straight. A peer on 82 would draw her, and find his cars' hits on her, up to 1.8 m off, and compute another city after a fight or a closing time. No clip records the crowd, so `REPLAY_VERSION` stays.
84: a walk in a shop, a bar or an office takes the time its way round the furniture takes at her pace, not that of 1.3 times the straight line, so who leaves one is at its door, and wherever she goes next, later. A peer on 83 would compute another city from the same log. No clip records the crowd, so `REPLAY_VERSION` stays.
85: who sees a second hazard while clearing a road from one goes on with that dodge, or, already running on after it, dodges the second from where they are and arrives that much later (`walkFromHere`). A peer on 84 would set them back on their schedule, metres off, and compute another city. No clip records the crowd, so `REPLAY_VERSION` stays.
86: who looks for work gets it where the fewest work, staff work a shift of hours wherever they work, set out in time for its start, before the place opens too, however tired, the last clerk at a counter stays on until another is in or it shuts, and who is run down gives up the seat or spot she held. A peer on 85 would compute another city from the same log. No clip records the crowd, so `REPLAY_VERSION` stays.
87: whoever the host's event names (run down, arrested, the criminal, the mechanic by a wreck) changes in the society at the same tick on every peer, six seconds after it (`EVENT_LEAD_TICKS`), as everyone drawn into it does; until 86 it was the tick each peer's brain heard of it, and a decision that fell between the ticks of two peers parted their cities for good. And an arrested suspect and her cop walk round the patrol car and get into it and out of it one after the other, which every peer's law times: the crowd's rows carry two activities more (`carInLed`, `carOutLed`), and an `arrestRide` names the second the two start getting in (it was the second the car drove off), an `arrestAlight` the second they start getting out, at the station or where the car found no way there, or the second it is known that they do not ride in it after all. A peer on 86 would compute another city from the same log. No clip records the crowd, so `REPLAY_VERSION` stays.
88: `ACT.hookCut` says in its `arg` whether every cable goes or only the first end he holds, and a player's cables stay when he gets into a car or out of one, his reel and cut taken from the wheel. A host on 87 would cut the cables of a guest who only calls off a misclick.
89: whoever is hired where she sits as a customer stays one until she leaves (`isStaffIn`); until 88 she was drawn at no place at all from the tick she got the job, and could stop the ragdolls' world. A peer on 88 would compute another city from the same log. No clip records the crowd, so `REPLAY_VERSION` stays.
90: the living city. A resident's row has the traits, body, drink, stress, group and act fields of `RESIDENT_INT` and `RESIDENT_FLOAT`; `EVENT_KIND`, `PURPOSE`, `ACTIVITY` and the life log's codes have more entries, and walk codes start after them; the host tells of the bus, the rubbish truck, litter and a street's fooling; what a hand holds is one word for residents and players (`packArms`), and `DOING` has a leap and a climb. A seat's answer says that a driver locks, holds on or stops (`SEATS_NOTICE`). Who joins gets the host's city as it stands (`MSG.city`), not only the log of its events. Every peer lives the society through itself, so an 89 would see other people doing other things.
91: who is under arrest, who has no home, and who lives over the shops. A resident's row has four columns more (`purse`, `cell`, `holds`, `rentMissed`), and purposes, crimes, venues, groups and the life log's codes have more entries, so walk codes start later; the places over the shops, the studio, the club, the card room, the red lamp house and the shelter stand in the city, and the same seed begins another one. `cell` says which cell of the police station she is held in, a player's record that he is held in one (`DOING.cell`, with its number), and the crews' records have a fourth figure, the officer who lets him out. A patrol car that has crashed with an arrested one in it is told (`EVENT_KIND.arrestWreck`), and so is who climbed out of it and ran (`brokeOut`); a player asks for that with `ACT.getOut`, whose seat is none of the table's. The police station has a room of its own, and a rowhome its back door only where nothing is built against it, with steps down into the yard, so walls and floors stand elsewhere. A peer on 90 would read the rows shifted by a column, refuse the record of a held player and meet a wall where the door is.
92: somebody on the run whom the police see go in at her own front door goes through the house and comes out at its back door (`INDOORS.through`). Every peer runs the chase through itself, so a 91 would see her run on down the street instead. Wages and the days a rent may be late are lower (`WAGE`, `DAYS_ALLOWED`): a 91 would leave people in flats they have lost. A snapshot car's record carries the number of the paint the host's traffic stood it in (a byte after the body byte); until 92 a guest saw a resident's car in the pool car's own paint.
93: a resident's row says whom she takes after (`who`, `descent`, `fatherDescent`), so every face, dress and temper of a seed is another; a suspect may flee in a car (`EVENT_KIND` 39 and 40, two life log codes, a seat code); drinks and food have held codes of their own and litter has room for 32 kinds; street doors and the graveyard's stones stand elsewhere, and five businesses have rooms, doors and seats, so the walk graph and every walk on it differ.
94: the weather: the host's pick is an event (`EVENT_KIND.weather`) and a field of the city a late guest is sent (`CityState.weather`), and people go by the rain. The park, its court, the garden, the graveyard, the alleys and the bus stop have a spot for each who comes, people leave town by the bus, the church, the shelter and the flats have doors, rooms and stairs, nobody drives about but a resident who is free to, and the hospital's draw is the same at every age, so the same seed is another city from its first tick. A leaping player's word has a value more: he hangs on an edge he caught or climbs it; a 93 would draw him falling where he hangs.
95: an arrest on foot has a grip: the crowd log has `footGrip` (a cop has hold of a player on foot, or he is loose), a player's record has `DOING.grasped` with how he is held, the activities `tackle` and `drag` are new, and a climbing cop's record carries his climbing speed. Cats and dogs take part in every hit as people do: a dog of the table is a row after the residents, so it can be the subject of a `knock` and an `ambulance` and the civilian id of a body record; its table has `hurtTick`, `knockX` and `knockZ`, and the log four codes more. A guest tells the host what his hand did with a small thing (`ACT.hand`: thrown, stood, taken), which the host used to guess from his records, and punches and hook fires may come half a second bunched. Frozen weather: three more picks (`sleet`, `ice`, `snow`), lying snow, and residents keep in and walk slower over an iced street. The garage's tow truck: `EVENT_KIND.serviceCar` counts three cars, a desktop's pool has three service pickups, and the garage has a roller door that is solid while down. Somebody knocked off their feet, or a cat or dog that is a resident, is told of (`EVENT_KIND.fell`, with the spot): their row stands them there and has them walk on from there, slower. A racer's row carries `softSince`: a car just put back passes through the others until its host says it is solid; a 94 would collide with it.
96: a prop can stand up again alone: `MSG.props` ends with what was mended (`Repairs`: a u16 count, then a u16 and a byte for each prop down that has stood up before or is taken away), and Reset scene in the open world stands props up without a scene clear; a 95 would refuse the message as too long. City Works is a place of the city and employs people: a resident can come off repairs in the street (`outOfCar` with `OUT_HOW.work`, 3) and be drawn mending (`ACTIVITY.mend`, 52). Cafe sets, the bus shelter's glass and benches, pots and indoor plants are solid, seven street props stand elsewhere, and the bus stop's door point and the ways to its spots moved. A 95 would live through another city from the same log. No clip records the crowd or these props, so `REPLAY_VERSION` stays.
97: a street sweeper goes round at night. The litter table begins with three services, `serviceCar` and `serviceOut` count three; `EVENT_KIND.sweepOut` (who drives it) and the log code `sweptOut` are new, so walk codes start one later. A car's part record has a flag (8) and `wheelLoose` bits 4 to 7 for a part or a wheel that is gone from the street: a 96 would leave it lying. Whoever runs in a foot chase goes over fences and low walls: a pose record can say `ACTIVITY.hop` (53) and `ACTIVITY.vault` (54), and the law steps its runners another way, so a 96 would run another chase.
98: people dress for the cold by the weather, whoever runs for a car goes only for one she can be at in eight seconds, and people walk one line along a row of stoops, so a 97 would have them stand and walk elsewhere. Two who walk into each other no longer knock each other down. A dog whose walker runs, is cuffed, knocked down or drives off trots home by itself: the dog table has one more column in the city a late guest is sent. The ambulance is a pickup and no police body, an idle `ambulanceStage` names its car too, and a pose record with the posture `down` is somebody carried: laid flat at that height.
99: every snapshot carries the host's weather, a byte after his realism slider, so everybody on a race course or in the derby drives in the same rain, snow or ice; a 98 would read the next bytes shifted by one. A guest sees how every car is driven: a wheel that spins or locks, its engine and its lights go by the word the host sends beside the snapshot. Whoever joins late is told who sits shot in a car, and a guest whose link has stalled keeps his place and asks for the city again. The city's law of motion moved on: two who pass turn a shoulder, a mourner of the second row stands in a gap of the first, whoever sets out dresses for 48 hours, foot cops run at strides of their own, whoever drives in a hurry goes round people and foresees them, police and ambulance crews send for the tow truck, and a cop's ride ends once. Stories pass from one resident to another: five columns more in a resident's row (role, learns, stage, lessons, agelessDays), five purposes, fifteen life log codes and five signs, the cast ages, and `STREAM.heir`; whoever has a story beside a life of her own keeps its hours. A pose record can say `ACTIVITY.brush` (55); a 98 would live through another city from the same log.
100: the log's `serviceCar` subject counts one code more: a car put away wears no service's body any longer, so a tow truck, bus, trash truck or sweeper keeps its body whoever leaves or steals it; a 99 would dress other cars. The law has a fifth case, kept for a player on foot: a police car's cop gets out after him, and whom it seats in the crowd's poses starts elsewhere. A person thrown keeps the cars' time on a frame cut short.
101: what happens becomes news: the crowd's log has the events `news`, `newsWho` and `newsAt`, the city a late guest is sent a table of 32 of them and three memories a resident. A role counts through `stories`, the cast and residents who took up a part. The driving range on a roof is a place people go up to, and each ball flies by the crowd's clock on every machine, so a 100 would live through another city from the same log. The roofs of 87 rear wings lie lower. A block whose pole is down is dark: its shops shut, its people come out, its crossings go by turns. Couples have evenings in (`isNightIn`) and go to bed and get up together, so a 100 would have them elsewhere, and asleep at other times. A golfer's ball at a player's head (`golfHead`) and a child scared by a bat (`scared`) are new events, and residents leave the third mat free. The city's litter table counts four services, with `iceCream`; `iceOut` tells who drives it and `horn` that a car honks, the log code `iceCreamOut` moves the walk codes up one, there is a walk purpose `iceCream` and a held thing `cone`, and a `serviceOut` subject past four times the walk nodes says the car was driven off. Who heard what decides friendships and calls to the police (`asked`, `askedPlayer`), so a 100 would work out others. Walkers draw in to the middle of the way at a turn beside a short stretch. A street is closed for the block party at the weekend, and its 8 barriers are things of the city's course. The club takes on one DJ, whom it keeps its decks for and one of the staff stands in for: other titles, spots and door-keepers there from the same seed. Friends who come in together sit at one table, the police come only for whoever struck, and street fights keep a longer quiet time between them. A golf ball that hits a child, a pet or somebody the police are after is news of its own (`golfChild`, `golfPet`, `golfPeace`). A player helps whoever lies there: the log has `helped` (somebody helped up or woken; right after an `ambulance`, that a player phoned for it; a number past the residents and dogs, a foot cop who gets up), his record can say `DOING.helpUp` and `DOING.phone`, and the life log's `helpedUp` moves the walk codes up one more. People face where they go when they draw in to the middle of the way at a corner. Somebody guards his parking spot, and his lawn chair is one of the course's things, before the barriers, and the last of what a hand can hold; whoever learns it from him comes to his house. Children play catch and are fetched after dark, and what is swung strikes with its own blow. A car's windows stop a dummy again after the car was out of his world for a while. Two who go hand in hand are pushed aside as one. Neighbors go to the block party (a place at the end of the list, a purpose and a draw stream more), somebody cooks there (an activity and a held thing more), a grill, two tables and a speaker stand in the city's course, and a player can call another party (an event more, and the tick it was called in the city's state). The host says what the police are after a player for, with the step of the chase, and what everybody has on to who joins. A player's record can say he dances (`DOING.dance`), and Frank's way to his chair takes one body record more. Dogs have a temper, a size and a deed in their row, walk to one place in the park and are led another way, and whoever walks clear past the end of a shelter is no longer drawn across it.
102: Rita Repo tows badly parked cars to her lot: the events `repoOut`, `repoCar`, `repoBack`, `repoed`, `repoLost` and `repoFined`, the life log's `repoedOut`, `wasTowed` and `repoFined`, the news `tookBack` and `ritaFined`, two purposes (`payRita`, `chaseTruck`), one place more (Rita's lot) and one body more in `serviceCar`; the walk codes move up. A cop or a medic on the hook keeps his feet, his record in `MSG.bodies` roped or pinned as a resident's is: a 101 would refuse every such frame whole; `footChase` may name a cop who was on somebody else's case. A blow (`ACT.punch`) may go up or down, and a window struck by a player's club or shot is the event `paneHit` with its spot and the news `smashedPane`; a wreck section ends with the small dents and bullet holes in the car's paint (a count byte, then 8 bytes a hit), and a car with one is `marked`; its glass bits are followed by a byte a pane, where its cracks start; and a fall for which a player is to blame and no cop saw carries a `walker` triple after its spot, so whoever stands there phones the police: a 101 would send nobody to the phone and live another day. A cop who waits with somebody in cuffs for the car stays where he had to step aside to.
*/
export const NET_VERSION = 102;

/** m/s per wire step of a car's wheelspin: 255 steps reach 63.75 m/s, past every class's unboosted top (muscle 59.7 m/s); a spin beyond reads as the max, where the dial is on the redline anyway. */
const SPIN_STEP = 0.25;

/** Most cars a snapshot or derby board may carry (the engine's `MAX_CARS`). */
export const MAX_NET_CARS = 32;

/**
 * Quantization, in steps per unit. Integers on purpose: the writer's array methods take these, and a
 * Smi argument is never boxed (see `Writer.q16s`).
 */
const Q_PER = {
  /** Body-frame particle positions (m). */
  pos: 2000,
  /** Cluster skin maps (unitless 3×3). */
  xf: 8192,
  /** Euler angles (rad), sensor compression (m), impact entries, hinge values. */
  fine: 10000,
  /** Velocity (m/s). */
  vel: 100,
  /** Yaw rate (rad/s). */
  rate: 1000,
  /** Quaternion components. */
  quat: 32767,
} as const;

/** Quantization steps, `1 / Q_PER` (the same doubles as the literals 1/2000, 1e-4, 0.01 …). */
export const Q = {
  pos: 1 / Q_PER.pos,
  xf: 1 / Q_PER.xf,
  fine: 1 / Q_PER.fine,
  vel: 1 / Q_PER.vel,
  rate: 1 / Q_PER.rate,
  quat: 1 / Q_PER.quat,
} as const;

/** Numbers in a car's deform `impact` block (`DeformNetState.impact`): the hit, the wrinkle, buckle, squash and the roof's imprint. */
const IMPACT = 12;

/** Per-car array sizes, from `StreamedDeformation.netSizes()` and `DeformableCar.partNetSizes()`. */
export interface NetLayout {
  masses: number;
  clusters: number;
  sensors: number;
  parts: number;
  wheels: number;
}

export interface CarFrame {
  x: number;
  y: number;
  z: number;
  /** Group Euler angles, YXZ order (yaw in (−π, π]). */
  yaw: number;
  pitch: number;
  roll: number;
  vx: number;
  vy: number;
  vz: number;
  /** Yaw rate (rad/s). */
  wy: number;
  crashed: boolean;
  /** Fleet disc edge (EdgeFall): gone in smoke (`setVaporized`), or a falling fake past the rim (no mesh updates). */
  vaporized: boolean;
  falling: boolean;
  /** Police sirens flashing (race police chase). */
  sirens: boolean;
  /** `EXIT_PANES` index of the pane the driver was thrown out through, 0 while he is at the wheel (`DeformableCar.driverOut`). */
  driverOut: number;
  /** Nobody is in the car and a player may take it, as the host's open world knows it (`NetGame.carEmpty`); false everywhere else and in a highlight's keyframe. */
  empty: boolean;
  /** The paint the host's traffic stood the car in, by number (`NetGame.carPaint`); 0 for its own, everywhere else and in a highlight's keyframe. */
  paint: number;
  /** Index into `CAR_STYLE_IDS` / `VEHICLE_CLASS_IDS`: the body the client must build for this car. */
  style: number;
  cls: number;
  /** Its driver's boost meter (0-1), as the host knows it; -1 for a car with no nitrous (police, traffic, nobody driving). */
  meter: number;
  /** m/s the driven wheels' tread runs ahead of the body (`drive.spinSpeed`); the gauge's gear and revs and the drawn wheelspin read it on a client. */
  spin: number;
  /** The car stands otherwise than as built (`carriesWreck`): its wreck section rides, and a client that holds damage, a missing part or an open door repairs its car when this reads false. */
  marked: boolean;
  /** The wreck section (deform + parts) rides with this frame. */
  wreck: boolean;
  readonly deform: DeformNetState;
  readonly parts: PartNetState;
}

export interface Snapshot {
  seq: number;
  /** Host clock (s). */
  time: number;
  keyframe: boolean;
  /**
   * How many times the host has cleared its scene (`CrashEngine.clearScene`: a scene change, loop, reset, race start), mod 128.
   * It rides in the keyframe byte's spare bits (an older host sends 0, an older client ignores them), so the layout and
   * `NET_VERSION` stay. A client that draws a snapshot whose count differs from the last one drawn clears its own scene.
   */
  clearGen: number;
  count: number;
  /** The host's arcade (0) ↔ realistic (1) slider, `HANDLING.realism` (1/255 steps). */
  realism: number;
  /** The host's weather, its place in `WEATHER_CHOICES` (the open world's own goes by its crowd's log). */
  weather: number;
  /** Index into `PHASES`, and the host's time scale (slow-mo), so the client HUD and FX follow it. */
  phase: number;
  timeScale: number;
  /** Grows to `count` (`ensureFrames`); entries past `count` are stale. */
  readonly cars: CarFrame[];
}

export function makeCarFrame(L: NetLayout): CarFrame {
  return {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    wy: 0,
    crashed: false,
    vaporized: false,
    falling: false,
    sirens: false,
    driverOut: 0,
    empty: false,
    paint: 0,
    style: 0,
    cls: 0,
    meter: -1,
    spin: 0,
    marked: false,
    wreck: false,
    deform: {
      local: new Float32Array(L.masses * 3),
      skinPos: new Float32Array(L.masses * 3),
      skinXf: new Float32Array(L.clusters * 9),
      sensor: new Float32Array(L.sensors),
      impact: new Float32Array(IMPACT),
      popped: 0,
      skinPopped: 0,
      flags: 0,
      crush: new Float32Array(FACES),
      crushBaked: new Float32Array(FACES),
      engineTravel: 0,
      killTravel: 0,
    },
    parts: {
      flags: new Uint8Array(L.parts),
      hinge: new Float32Array(L.parts * 3),
      lamps: 0,
      glass: 0,
      glassAt: new Uint8Array(GLASS_NAMES.length),
      wheelLoose: 0,
      wheels: new Float32Array(L.wheels * 7),
      scrapes: new Uint8Array(SCRAPE_MAX * STROKE_BYTES),
      scrapeCount: 0,
      dints: new Uint8Array(HIT_MAX * HIT_BYTES),
      dintCount: 0,
    },
  };
}

export function makeSnapshot(): Snapshot {
  return { seq: 0, time: 0, keyframe: false, clearGen: 0, count: 0, realism: 0, weather: 0, phase: 0, timeScale: 1, cars: [] };
}

export function ensureFrames(s: Snapshot, n: number, L: NetLayout): void {
  while (s.cars.length < n) s.cars.push(makeCarFrame(L));
}

export class Writer {
  readonly bytes: Uint8Array<ArrayBuffer>;
  private readonly view: DataView;
  off = 0;

  constructor(size = 1 << 16) {
    this.bytes = new Uint8Array(size);
    this.view = new DataView(this.bytes.buffer);
  }

  u8(v: number): void {
    this.view.setUint8(this.off, v);
    this.off += 1;
  }
  u16(v: number): void {
    this.view.setUint16(this.off, v, true);
    this.off += 2;
  }
  u32(v: number): void {
    this.view.setUint32(this.off, v >>> 0, true);
    this.off += 4;
  }
  f32(v: number): void {
    this.view.setFloat32(this.off, v, true);
    this.off += 4;
  }
  /** `f32` over `a[from .. from + n)`. */
  f32s(a: ArrayLike<number>, n: number, from = 0): void {
    for (let i = from; i < from + n; i++) {
      this.view.setFloat32(this.off, a[i]!, true);
      this.off += 4;
    }
  }
  f64(v: number): void {
    this.view.setFloat64(this.off, v, true);
    this.off += 8;
  }
  /** `v` in steps of `step`, clamped to ±32767 steps. */
  q16(v: number, step: number): void {
    const n = Math.round(v / step);
    this.view.setInt16(this.off, n > 32767 ? 32767 : n < -32767 ? -32767 : n || 0, true);
    this.off += 2;
  }
  /**
   * `q16(a[i], 1 / per)` over `a[from .. from + n)`, its arithmetic inlined. The codec hands the writer
   * doubles only this way (and `f32s`): `writeSnapshot` runs cold (2 Hz highlight keyframes) in Maglev,
   * which does not inline these calls, so a double argument (a value, or a `Q` step: a double field) was
   * boxed in a HeapNumber per call, ~1.6 KB per 32-car snapshot with 11 wrecks. `per` is a Smi.
   */
  q16s(a: ArrayLike<number>, n: number, per: number, from = 0): void {
    const step = 1 / per;
    for (let i = from; i < from + n; i++) {
      const v = Math.round(a[i]! / step);
      this.view.setInt16(this.off, v > 32767 ? 32767 : v < -32767 ? -32767 : v || 0, true);
      this.off += 2;
    }
  }
  /** The bytes written so far (a view: send or copy it before the next write). */
  done(): Uint8Array<ArrayBuffer> {
    return this.bytes.subarray(0, this.off);
  }
  /** UTF-8, at most 255 bytes (longer is cut), length first. */
  str(s: string): void {
    const b = new TextEncoder().encode(s).subarray(0, 255);
    this.u8(b.length);
    this.bytes.set(b, this.off);
    this.off += b.length;
  }
}

export class Reader {
  private view: DataView = new DataView(new ArrayBuffer(0));
  off = 0;

  reset(data: Uint8Array): this {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.off = 0;
    return this;
  }
  get length(): number {
    return this.view.byteLength;
  }
  u8(): number {
    return this.view.getUint8(this.off++);
  }
  u16(): number {
    const v = this.view.getUint16(this.off, true);
    this.off += 2;
    return v;
  }
  u32(): number {
    const v = this.view.getUint32(this.off, true);
    this.off += 4;
    return v;
  }
  f32(): number {
    const v = this.view.getFloat32(this.off, true);
    this.off += 4;
    return v;
  }
  /** An f32 that must be finite (positions, clocks): a host never sends NaN or ±Infinity. */
  fin32(): number {
    const v = this.f32();
    if (!Number.isFinite(v)) throw new RangeError("non-finite value");
    return v;
  }
  f64(): number {
    const v = this.view.getFloat64(this.off, true);
    this.off += 8;
    return v;
  }
  q16(step: number): number {
    const v = this.view.getInt16(this.off, true) * step;
    this.off += 2;
    return v;
  }
  q16s(out: Float32Array, n: number, step: number): void {
    for (let i = 0; i < n; i++) out[i] = this.q16(step);
  }
  str(): string {
    const n = this.u8();
    const s = new TextDecoder().decode(new Uint8Array(this.view.buffer, this.view.byteOffset + this.off, n));
    this.off += n;
    return s;
  }
}

/** Most bytes `writeSnapshot` writes for `n` cars: each a 31-byte pose with a wreck section, every part (a flag byte and 3 hinge values of 2 bytes: 7) and wheel (20) loose, and a full stroke list. */
export function snapshotMaxBytes(n: number, L: NetLayout): number {
  const wreck = L.masses * 12 + L.clusters * 18 + L.sensors * 2 + IMPACT * 2 + 13 + FACES * 4 + L.parts * 7 + 4 + L.wheels * 20 + 1 + SCRAPE_MAX * STROKE_BYTES + 1 + HIT_MAX * HIT_BYTES + GLASS_NAMES.length;
  return 18 + n * (31 + wreck);
}

/** A car's doubles staged for `f32s`/`q16s` (see `Writer.q16s`). */
const STAGE = new Float64Array(10);

/** Deform + parts of one car: what fixes its skin and hulls. */
export function writeWreck(w: Writer, f: CarFrame, L: NetLayout): void {
  const d = f.deform;
  w.q16s(d.local, L.masses * 3, Q_PER.pos);
  w.q16s(d.skinPos, L.masses * 3, Q_PER.pos);
  w.q16s(d.skinXf, L.clusters * 9, Q_PER.xf);
  w.q16s(d.sensor, L.sensors, Q_PER.fine);
  w.q16s(d.impact, IMPACT, Q_PER.fine);
  w.u32(d.popped);
  w.u32(d.skinPopped);
  w.u8(d.flags);
  STAGE[0] = d.engineTravel;
  STAGE[1] = d.killTravel;
  w.q16s(STAGE, 2, Q_PER.pos);
  w.q16s(d.crush, FACES, Q_PER.fine);
  w.q16s(d.crushBaked, FACES, Q_PER.fine);
  const p = f.parts;
  for (let i = 0; i < L.parts; i++) {
    const flags = p.flags[i]!;
    w.u8(flags);
    w.q16s(p.hinge, 3, Q_PER.fine, i * 3);
  }
  w.u8(p.lamps);
  w.u16(p.glass);
  for (let i = 0; i < p.glassAt.length; i++) w.u8(p.glassAt[i]!);
  w.u8(p.wheelLoose);
  for (let i = 0; i < L.wheels; i++) {
    if (((p.wheelLoose >> i) & 1) === 0) continue;
    const o = i * 7;
    w.f32s(p.wheels, 3, o);
    w.q16s(p.wheels, 4, Q_PER.quat, o + 3);
  }
  w.u8(p.scrapeCount);
  for (let i = 0; i < p.scrapeCount * STROKE_BYTES; i++) w.u8(p.scrapes[i]!);
  w.u8(p.dintCount);
  for (let i = 0; i < p.dintCount * HIT_BYTES; i++) w.u8(p.dints[i]!);
}

function readWreck(r: Reader, f: CarFrame, L: NetLayout): void {
  const d = f.deform;
  r.q16s(d.local, L.masses * 3, Q.pos);
  r.q16s(d.skinPos, L.masses * 3, Q.pos);
  r.q16s(d.skinXf, L.clusters * 9, Q.xf);
  r.q16s(d.sensor, L.sensors, Q.fine);
  r.q16s(d.impact, IMPACT, Q.fine);
  d.popped = r.u32();
  d.skinPopped = r.u32();
  d.flags = r.u8();
  d.engineTravel = r.q16(Q.pos);
  d.killTravel = r.q16(Q.pos);
  r.q16s(d.crush, FACES, Q.fine);
  r.q16s(d.crushBaked, FACES, Q.fine);
  const p = f.parts;
  for (let i = 0; i < L.parts; i++) {
    const flags = r.u8();
    p.flags[i] = flags;
    p.hinge[i * 3] = r.q16(Q.fine);
    p.hinge[i * 3 + 1] = r.q16(Q.fine);
    p.hinge[i * 3 + 2] = r.q16(Q.fine);
  }
  p.lamps = r.u8();
  p.glass = r.u16();
  for (let i = 0; i < p.glassAt.length; i++) p.glassAt[i] = r.u8();
  p.wheelLoose = r.u8();
  for (let i = 0; i < L.wheels; i++) {
    if (((p.wheelLoose >> i) & 1) === 0) continue;
    const o = i * 7;
    p.wheels[o] = r.fin32();
    p.wheels[o + 1] = r.fin32();
    p.wheels[o + 2] = r.fin32();
    for (let k = 3; k < 7; k++) p.wheels[o + k] = r.q16(Q.quat);
  }
  const strokes = r.u8();
  if (strokes > SCRAPE_MAX) throw new RangeError(`a wreck section with ${strokes} paint strokes, past the ${SCRAPE_MAX} a car keeps`);
  p.scrapeCount = strokes;
  for (let i = 0; i < strokes * STROKE_BYTES; i++) p.scrapes[i] = r.u8();
  const dints = r.u8();
  if (dints > HIT_MAX) throw new RangeError(`a wreck section with ${dints} hits in the paint, past the ${HIT_MAX} a car keeps`);
  p.dintCount = dints;
  for (let i = 0; i < dints * HIT_BYTES; i++) p.dints[i] = r.u8();
}

export function writeSnapshot(w: Writer, s: Snapshot, L: NetLayout): void {
  w.u8(MSG.snapshot);
  w.u8((s.keyframe ? 1 : 0) | ((s.clearGen & 127) << 1));
  w.u16(s.seq & 0xffff);
  w.f64(s.time);
  w.u8(s.count);
  w.u8(Math.round(Math.max(0, Math.min(1, s.realism)) * 255));
  w.u8(s.weather);
  w.u8(s.phase);
  w.u16(Math.round(Math.max(0, Math.min(6, s.timeScale)) * 10000));
  for (let i = 0; i < s.count; i++) {
    const f = s.cars[i]!;
    w.u8((f.crashed ? 1 : 0) | (f.wreck ? 2 : 0) | (f.vaporized ? 4 : 0) | (f.falling ? 8 : 0) | (f.sirens ? 16 : 0) | ((f.driverOut & 3) << 5) | (f.marked ? 128 : 0));
    w.u8((f.style & 15) | ((f.cls & 7) << 4) | (f.empty ? 128 : 0));
    w.u8(f.paint);
    w.u8(f.meter < 0 ? METER_NONE : Math.round(Math.min(1, f.meter) * METER_FULL));
    w.u8(Math.min(255, Math.round(f.spin / SPIN_STEP)));
    const p = STAGE;
    p[0] = f.x;
    p[1] = f.y;
    p[2] = f.z;
    p[3] = detAtan2(detSin(f.yaw), detCos(f.yaw));
    p[4] = f.pitch;
    p[5] = f.roll;
    p[6] = f.vx;
    p[7] = f.vy;
    p[8] = f.vz;
    p[9] = f.wy;
    w.f32s(p, 3);
    w.q16s(p, 3, Q_PER.fine, 3);
    w.q16s(p, 3, Q_PER.vel, 6);
    w.q16s(p, 1, Q_PER.rate, 9);
    if (f.wreck) writeWreck(w, f, L);
  }
}

/** Reads a whole snapshot message (type byte included) into `s`, growing its frames as needed. */
export function readSnapshot(r: Reader, s: Snapshot, L: NetLayout): void {
  r.u8();
  const head = r.u8();
  s.keyframe = (head & 1) !== 0;
  s.clearGen = head >> 1;
  s.seq = r.u16();
  s.time = r.f64();
  s.count = r.u8();
  if (!Number.isFinite(s.time)) throw new RangeError("non-finite host time");
  if (s.count < 1 || s.count > MAX_NET_CARS) throw new RangeError(`snapshot of ${s.count} cars`);
  s.realism = r.u8() / 255;
  s.weather = r.u8();
  s.phase = r.u8();
  s.timeScale = r.u16() / 10000;
  ensureFrames(s, s.count, L);
  for (let i = 0; i < s.count; i++) {
    const f = s.cars[i]!;
    const flags = r.u8();
    f.crashed = (flags & 1) !== 0;
    f.wreck = (flags & 2) !== 0;
    f.vaporized = (flags & 4) !== 0;
    f.falling = (flags & 8) !== 0;
    f.sirens = (flags & 16) !== 0;
    f.marked = (flags & 128) !== 0;
    f.driverOut = (flags >> 5) & 3;
    const body = r.u8();
    f.style = body & 15;
    f.cls = (body >> 4) & 7;
    f.empty = (body & 128) !== 0;
    f.paint = r.u8();
    const meter = r.u8();
    f.meter = meter === METER_NONE ? -1 : meter / METER_FULL;
    f.spin = r.u8() * SPIN_STEP;
    f.x = r.fin32();
    f.y = r.fin32();
    f.z = r.fin32();
    f.yaw = r.q16(Q.fine);
    f.pitch = r.q16(Q.fine);
    f.roll = r.q16(Q.fine);
    f.vx = r.q16(Q.vel);
    f.vy = r.q16(Q.vel);
    f.vz = r.q16(Q.vel);
    f.wy = r.q16(Q.rate);
    if (f.wreck) readWreck(r, f, L);
  }
}

/** What a client's input packet asks of the host besides driving: a tap's respawn, a hold's reset with the damage kept, and in the lobby (no race rules) its car put back at a Havana spawn, repaired. */
export const INPUT_RESPAWN = 1;
export const INPUT_HOLD = 2;
export const INPUT_RESET = 4;

/** A boost meter on the wire: 0..`METER_FULL` is empty to full, `METER_NONE` a car with no nitrous. */
const METER_FULL = 254;
const METER_NONE = 255;
/** Client → host: this peer's shaped drive input, what it asks of the host (`INPUT_RESPAWN` | `INPUT_HOLD` | `INPUT_RESET`), and its own boost meter (0-1) (6 bytes). */
export function writeInput(w: Writer, input: DriveInput, ask = 0, meter = 0): void {
  w.u8(MSG.input);
  w.u8(Math.round(Math.max(-1, Math.min(1, input.throttle)) * 127) & 0xff);
  w.u8(Math.round(Math.max(-1, Math.min(1, input.steer)) * 127) & 0xff);
  w.u8(Math.round(Math.max(0, Math.min(1, input.brake)) * 255));
  w.u8((input.ebrake ? 1 : 0) | (input.boost ? 2 : 0) | ((ask & INPUT_RESPAWN) !== 0 ? 4 : 0) | ((ask & INPUT_HOLD) !== 0 ? 8 : 0) | ((ask & INPUT_RESET) !== 0 ? 16 : 0));
  w.u8(Math.round(Math.max(0, Math.min(1, meter)) * METER_FULL));
}

/** A thrown driver as `launch` made him: car, pane and driver, then 22 f32 (position, car-local position, direction, orientation, relative and car velocity, spin). */
export function writeEjection(w: Writer, e: Ejection): void {
  w.u8(e.car);
  w.u8(EXIT_PANES.indexOf(e.exit) | (e.cop ? 4 : 0));
  w.f32s([e.pos.x, e.pos.y, e.pos.z, e.local.x, e.local.y, e.local.z, e.dir.x, e.dir.y, e.dir.z], 9);
  w.f32s([e.quat.x, e.quat.y, e.quat.z, e.quat.w], 4);
  w.f32s([e.rel.x, e.rel.y, e.rel.z, e.carVel.x, e.carVel.y, e.carVel.z, e.spin.x, e.spin.y, e.spin.z], 9);
}

/** Reads `writeEjection`'s bytes into `e`; a car, pane or number no host sends is a RangeError. */
export function readEjection(r: Reader, e: Ejection): void {
  e.car = r.u8();
  const bits = r.u8();
  const exit = EXIT_PANES[bits & 3];
  if (e.car >= MAX_NET_CARS || !exit) throw new RangeError("ejection of no car or pane");
  e.exit = exit;
  e.cop = (bits & 4) !== 0;
  e.pos.set(r.fin32(), r.fin32(), r.fin32());
  e.local.set(r.fin32(), r.fin32(), r.fin32());
  e.dir.set(r.fin32(), r.fin32(), r.fin32());
  e.quat.set(r.fin32(), r.fin32(), r.fin32(), r.fin32());
  e.rel.set(r.fin32(), r.fin32(), r.fin32());
  e.carVel.set(r.fin32(), r.fin32(), r.fin32());
  e.spin.set(r.fin32(), r.fin32(), r.fin32());
}

/** Host → clients: a driver was thrown out at host clock `time` (s), the clock snapshots carry; the clients launch the dummy when their draw time reaches it. */
export function writeEject(w: Writer, e: Ejection, time: number): void {
  w.u8(MSG.eject);
  w.f64(time);
  writeEjection(w, e);
}

/** `writeEject`'s message in a buffer of its own (type, host clock f64, `writeEjection`'s 2 + 22 × 4 bytes): one per throw, a handful a race. */
export function packEject(e: Ejection, time: number): Uint8Array<ArrayBuffer> {
  const w = new Writer(1 + 8 + 2 + 22 * 4);
  writeEject(w, e, time);
  return w.done();
}

/** Reads `writeEject`'s message into `e`; returns its host clock. */
export function readEject(r: Reader, e: Ejection): number {
  r.u8();
  const time = r.f64();
  if (!Number.isFinite(time)) throw new RangeError("non-finite host time");
  readEjection(r, e);
  return time;
}

/** Reads a client's input packet into `out`: returns what it asks (`INPUT_RESPAWN` | `INPUT_HOLD` | `INPUT_RESET`); its meter goes to `meterOut[0]`. */
export function readInput(r: Reader, out: DriveInput, meterOut: Float64Array): number {
  r.u8();
  out.throttle = ((r.u8() << 24) >> 24) / 127;
  out.steer = ((r.u8() << 24) >> 24) / 127;
  out.brake = r.u8() / 255;
  const bits = r.u8();
  out.ebrake = (bits & 1) !== 0;
  out.boost = (bits & 2) !== 0;
  meterOut[0] = r.u8() / METER_FULL;
  return ((bits & 4) !== 0 ? INPUT_RESPAWN : 0) | ((bits & 8) !== 0 ? INPUT_HOLD : 0) | ((bits & 16) !== 0 ? INPUT_RESET : 0);
}

/**
 * A derby match as clients render it (`DerbyMatch`'s public state, from the host): the board, the
 * clock and the result, plus which cars network peers drive in this match and the bowl radius.
 */
export interface DerbyNetState {
  /** Bumped per match the host begins; a new round re-seats a client (or makes it spectate). */
  round: number;
  /** A match is running or decided; false in a public lobby (cars parked, no rules). */
  active: boolean;
  /** Match time and winner hold (s). */
  time: number;
  hold: number;
  /** Bowl radius (m), `derbyRadius` of the match's field. */
  radius: number;
  winnerId: number | null;
  winnerName: string | null;
  decided: DerbyDecided | null;
  /** Seconds until a public derby starts, null outside a lobby. */
  lobby: number | null;
  /** Bit i: car i is a network peer's in this match. */
  seats: number;
  board: DerbyBoardRow[];
}

const DECIDED: readonly (DerbyDecided | null)[] = [null, "wreck", "countout", "time"];

export function writeDerby(w: Writer, s: DerbyNetState): void {
  w.u8(MSG.derby);
  w.u8((s.active ? 1 : 0) | (s.winnerId != null ? 2 : 0) | (s.lobby != null ? 4 : 0));
  w.u16(s.round & 0xffff);
  w.f32(s.time);
  w.f32(s.hold);
  w.f32(s.radius);
  w.u32(s.seats);
  w.u8(DECIDED.indexOf(s.decided));
  if (s.winnerId != null) {
    w.u8(s.winnerId);
    w.str(s.winnerName ?? "");
  }
  if (s.lobby != null) w.f32(s.lobby);
  w.u8(s.board.length);
  for (const r of s.board) {
    w.u8(r.id);
    w.str(r.name);
    w.u16(Math.max(0, Math.min(0xffff, r.score)));
    w.u8(Math.min(255, r.hits));
    w.u8(Math.min(255, r.disables));
    w.u8((r.alive ? 1 : 0) | (r.out ? 2 : 0));
    w.u16(Math.round(Math.max(0, Math.min(6553.5, r.clock)) * 10));
  }
}

/** Reads a whole derby message (type byte included). */
export function readDerby(r: Reader): DerbyNetState {
  r.u8();
  const flags = r.u8();
  const round = r.u16();
  const time = r.fin32();
  const hold = r.fin32();
  const radius = r.fin32();
  const seats = r.u32();
  const decided = DECIDED[r.u8()] ?? null;
  let winnerId: number | null = null;
  let winnerName: string | null = null;
  if (flags & 2) {
    winnerId = r.u8();
    if (winnerId >= MAX_NET_CARS) throw new RangeError(`derby winner ${winnerId}`);
    winnerName = r.str();
  }
  const lobby = flags & 4 ? r.fin32() : null;
  const board: DerbyBoardRow[] = [];
  const n = r.u8();
  if (n > MAX_NET_CARS) throw new RangeError(`derby board of ${n}`);
  for (let k = 0; k < n; k++) {
    const id = r.u8();
    const name = r.str();
    const score = r.u16();
    const hits = r.u8();
    const disables = r.u8();
    const bits = r.u8();
    board.push({ id, name, score, hits, disables, alive: (bits & 1) !== 0, out: (bits & 2) !== 0, clock: r.u16() / 10 });
  }
  return { round, active: (flags & 1) !== 0, time, hold, radius, winnerId, winnerName, decided, lobby, seats, board };
}

/** The game the lobby's Go switch starts; the open world has none to start: its lobby on the city's course is the game. */
export const GAME_KINDS = ["race", "campaign", "survival", "derby", "openworld"] as const;
export type GameKind = (typeof GAME_KINDS)[number];

/** The longest campaign playlist a host may send (the course menu has 10). */
export const MAX_PLAYLIST = 16;

/**
 * The Havana lobby's start gate: how many players the host wants before Go works, the game it starts, the course a race or Survival run
 * is on ("" for the others) and the campaign's courses in play order (empty outside a campaign).
 */
export interface LobbyGate {
  min: number;
  kind: GameKind;
  course: string;
  playlist: readonly string[];
}

/**
 * `MSG.race`: the host's rules state (null between races), its public lobby countdown and course, the field's driver-look seed (`driverLook`),
 * and while the room waits in the Havana lobby its start gate (null once a game runs).
 */
export interface RaceNetState {
  lobby: number | null;
  trackId: string;
  look: number;
  gate: LobbyGate | null;
  /** Seconds before the host moves a campaign on from the round it just ran (null: not between rounds, or the host waits for its Next). */
  next: number | null;
  snap: RaceSnapshot | null;
}

const COURSE_ID = z.string().max(64);
const GATE = z.object({
  min: z.number().int().min(1).max(ROOM_MAX),
  kind: z.enum(GAME_KINDS),
  course: COURSE_ID.default(""),
  playlist: z.array(COURSE_ID).max(MAX_PLAYLIST).default([]),
});

const RACE_MSG = z.object({
  lobby: z.number().nullable(),
  trackId: z.string().max(64),
  look: z.number().int().min(0).max(0xffffffff),
  gate: GATE.nullable().default(null),
  next: z.number().nullable().default(null),
  snap: z.unknown(),
});

/**
 * A campaign table as the host's race message carries it: bounded, and every car id of `entry` has its row (`Campaign.restore` needs that).
 * The names are cleaned where they are taken in (`RaceDirector.applySnapshot`).
 */
const CAMPAIGN_SNAP = z
  .object({
    tracks: z.array(z.string().max(64)).min(1).max(32),
    round: z.number().int().min(0).max(32),
    entry: z.array(z.number().int().min(0).max(MAX_NET_CARS - 1)).max(MAX_NET_CARS),
    standings: z
      .array(
        z.object({
          id: z.number().int().min(0).max(MAX_NET_CARS - 1),
          name: z.string().max(64),
          kind: z.enum(["player", "ai", "remote"]),
          aggression: z.number().finite().min(0).max(1),
          points: z.number().int().min(0).max(10_000),
          wins: z.number().int().min(0).max(32),
          places: z.array(z.number().int().min(0).max(MAX_NET_CARS)).max(32),
        }),
      )
      .max(MAX_NET_CARS),
  })
  .refine((c) => c.entry.every((id) => c.standings.some((r) => r.id === id)), "every entry has a standings row");

/**
 * A race message's cars as a shape header: the record's key names once (`cols`), each car a row of values in that order. A row of
 * the wrong length reads as missing values, which the car's own checks (an id in range) and `RaceSession.restore` take as they come.
 */
const CARS = z
  .object({ cols: z.array(z.string().max(32)).max(64), rows: z.array(z.array(z.unknown()).max(64)).max(MAX_NET_CARS) })
  .transform(({ cols, rows }) => rows.map((row) => Object.fromEntries(cols.map((col, i) => [col, row[i]]))))
  .pipe(z.array(z.looseObject({ id: z.number().int().min(0).max(MAX_NET_CARS - 1) })));

/**
 * The parts of a `RaceSnapshot` that size what `RaceSession.restore` builds: a lap count far above any
 * race the host can set up (`MAX_LAPS`) and at most a full field. The rest is applied as is.
 */
const RACE_SNAP = z.looseObject({
  laps: z.number().int().min(1).max(99),
  time: z.number().finite(),
  cars: CARS,
  order: z.array(z.number().int()).max(MAX_NET_CARS),
  firstAt: z.array(z.number().nullable()).max(100 * 256),
  survival: z.object({ bustTime: z.number().finite().min(0).max(600) }).nullable().default(null),
  pack: z
    .object({
      cops: z.number().int().min(0).max(MAX_NET_CARS),
      wrecked: z.number().int().min(0).max(10_000),
      cause: z.enum(["busted", "wrecked", "ended"]).nullable().default(null),
    })
    .nullable()
    .default(null),
  campaign: CAMPAIGN_SNAP.nullable().default(null),
  standings: z.boolean().default(false),
});

/** Decimals a race message keeps on a non-integer number (ms, mm): every screen that shows one rounds far coarser. */
const RACE_PRECISION = 1000;

/** A whole race message: the type byte, then the state as UTF-8 JSON, its cars as a shape header and its fractions to `RACE_PRECISION`. */
export function writeRace(s: RaceNetState): Uint8Array<ArrayBuffer> {
  const cols = s.snap && s.snap.cars.length > 0 ? Object.keys(s.snap.cars[0]!) : [];
  const wire = { ...s, snap: s.snap && { ...s.snap, cars: { cols, rows: s.snap.cars.map((car) => cols.map((col) => (car as unknown as Record<string, unknown>)[col])) } } };
  const body = new TextEncoder().encode(JSON.stringify(wire, (_key, v: unknown) => (typeof v === "number" && !Number.isInteger(v) ? Math.round(v * RACE_PRECISION) / RACE_PRECISION : v)));
  const msg = new Uint8Array(body.length + 1);
  msg[0] = MSG.race;
  msg.set(body, 1);
  return msg;
}

/**
 * What a race message says apart from what changes every tick of a race: two states with the same key need no second message until the
 * keepalive. Left out are the race clock, each car's progress and the police hold's seconds (the client runs these on from the last
 * message, `RaceDirector.advanceClock`; the hold's start and end are in the key as on or off), the cars' position and road hint
 * (a client never reads them) and their wrong-way and draft seconds (the draft's start and end are in the key too).
 */
export function raceKey(s: RaceNetState): string {
  const snap = s.snap && { ...s.snap, time: 0, cars: s.snap.cars.map((c) => ({ ...c, progress: 0, x: 0, z: 0, seg: 0, safe: 0, wrongFor: 0, stopped: c.stopped > 0, draft: c.draft > 0 })) };
  return JSON.stringify({ ...s, snap });
}

/** Reads a whole race message; null when it is not JSON in that shape or its race is out of bounds. */
export function readRace(data: Uint8Array): RaceNetState | null {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(data.subarray(1)));
  } catch {
    return null;
  }
  const m = RACE_MSG.safeParse(raw);
  if (!m.success) return null;
  const head = { lobby: m.data.lobby, trackId: m.data.trackId, look: m.data.look, gate: m.data.gate, next: m.data.next };
  if (m.data.snap == null) return { ...head, snap: null };
  const snap = RACE_SNAP.safeParse(m.data.snap);
  // A peer's JSON in the host's `RaceSnapshot` shape: what sizes the session is checked above, the rest is taken as is.
  return snap.success ? { ...head, snap: snap.data as RaceSnapshot } : null;
}
