import * as THREE from "three";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { CHEST_HEIGHT, LOOK, SEATED_CHEST_HEIGHT } from "../ai/civilians/civilian-crowd-constants.ts";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { sizeOf } from "../ai/civilians/crowd-poses.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { animalPoses, animalRow } from "../ai/civilians/dog-spot.ts";
import { DOG, dogName } from "../ai/civilians/dog-table.ts";
import type { FootHud } from "../hud/hud-store.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { DOING, GRASP } from "../net/body-codec.ts";
import { sittingHead } from "../present/animal-figure.ts";
import { ANIMAL_SHAPES } from "../present/animal-shapes.ts";
import { REST_PITCH } from "../present/walker-camera.ts";
import { helpedLine } from "../present/speech-lines.ts";
import { WALK_SPEED } from "../present/walker-locomotion.ts";
import { wrapAngle } from "../present/walker-math.ts";
import { HELD, heldItem, isTasted } from "../world/openworld/held-items.ts";
import { citySeats, SEAT } from "../world/openworld/street-seats.ts";
import type { Place } from "../world/openworld/walk-graph.ts";
import type { Placed } from "../world/placements.ts";
import type { OnFootArms, WeaponId } from "./engine-onfoot-arms.ts";
import { LADDER_NEAR, LADDER_REACH, OnFootClimb } from "./engine-onfoot-climb.ts";
import { COUNTER_REACH, OnFootCoffee, SAME_FLOOR, type Service, SOLD } from "./engine-onfoot-coffee.ts";
import { feetUnder, type HandsHost, LOAD_FLOOR, type OnFootHands } from "./engine-onfoot-hands.ts";
import { OnFootRest } from "./engine-onfoot-rest.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import type { OnFootSteer } from "./engine-onfoot-steer.ts";
import { OnFootTalk, wouldTalk } from "./engine-onfoot-talk.ts";
import type { LyingThing } from "./engine-openworld.ts";
import { DOWN } from "./engine-openworld-downed.ts";
import { ActFigure, FACED, SHUFFLE_M } from "./onfoot-figure.ts";
import { likesHand, PET_S } from "./openworld-doings.ts";
import type { FigurePose } from "./openworld-players.ts";

/** What interacting needs of the on-foot director and the engine. */
export type InteractHost = HandsHost & {
  /** Whether this machine is a guest in a room: who holds a bin is the host's to say. */
  guest(): boolean;
  /** Guest: he reaches for load `index`; and the one the host has in his hands (-1: none). */
  askLoad(index: number): void;
  givenLoad(): number;
  /** Guest: one the host gave him that he can no longer take falls. */
  giveBackLoad(): void;
  /** The car index that names this machine's player. */
  ownCar(): number;
  /** Whether load `index` is in another player's hands. */
  loadTaken(index: number): boolean;
  /** The small thing lying nearest (x, z) that somebody whose feet are at `feet` m can reach, into `out`; false for none. */
  lyingNear(x: number, z: number, feet: number, out: LyingThing): boolean;
  /** What is in his hand now came from `at`: it lies there no more, and the others in a room see it. */
  thingTaken(at: THREE.Vector3): void;
};

type TargetKind = "none" | "seat" | "person" | "animal" | "counter" | "prop" | "thing" | "ladder" | "down";
/** `talk` and `approach` are his own body's; in the last two his figure is drawn in its place (`ActFigure`). */
type Doing = "free" | "talk" | "approach" | "figure" | "climb" | "grasped";

/** How often (Hz) he looks for something to act on: quick enough to read as at once, tuned by feel. */
const FIND_HZ = 5;
/** The one shown keeps the prompt this far (m) past its reach. Tuned by feel. */
const KEEP_M = 0.35;
/** What he faces most squarely is the target, the nearer of two alike: a metre counts as this much (rad) off his facing, and another must be this much (rad) better than the one shown to take the prompt. Tuned by feel. */
const OFF_PER_M = 0.3;
const KEEP_RAD = 0.3;
/** A seat is offered this far (m) from the spot in front of it, and to somebody no farther than this (m) behind that spot. Tuned by feel. */
const SEAT_REACH = 1.4;
const SEAT_BEHIND = 0.3;
/** A person is spoken to within this far (m) and this wide of his facing (cosine; the one shown keeps the prompt out to `KEPT_ARC`). Tuned by feel. */
const PERSON_REACH = 1.8;
const PERSON_ARC = 0.5;
const KEPT_ARC = 0.25;
/** From a seat his head turns to whoever sits beside him too: this wide of the way he sits (cosine). Tuned by feel. */
const SEATED_ARC = -0.2;
/** From a seat how near a thing is says nothing, he does not walk up to it: where he looks picks it, and another must be this much (rad) better than the one shown. Tuned by feel. */
const KEEP_SEATED_RAD = 0.15;
/** His eyes are this far (m) over his chest, as he sits. */
const EYES_OVER_CHEST = 0.25;
/** A person's body walks up to this far (m) from her spot in the crowd's rows (`openworld-bodies.ts`, `LEASH`). */
const BODY_STRAY = 3;
/** He faces her this long (s), and walks on beside her this far (m) off if she does not stop, this much faster (m/s) a metre he falls behind. Tuned by feel. */
const TALK_S = 3;
const TALK_GAP = 1;
const TALK_CLOSE_RATE = 3;
/** Seated, what the control was for a moment ago (s) is gone: the press was meant for that, and does not get him up. A double tap and the prompt's own delay fit in it. */
const JUST_GONE_S = 0.4;
/** From his seat he looks this long (s) at what he takes. Tuned by feel. */
const GLANCE_S = 1;
/** A cat or dog at rest is petted from this far (m) and wide of his facing (cosine, and the one shown's), on the floor he stands on (its feet this far (m) off his at most). Tuned by feel. */
const ANIMAL_REACH = 1.3;
const ANIMAL_ARC = 0.26;
const KEPT_ANIMAL_ARC = 0;
const ANIMAL_FLOOR = 0.3;
/** A bin or news box is lifted from this far (m) and wide of his facing (cosine, and the one shown's), its foot or middle this far (m) over or under the ground he stands on at most. Tuned by feel. */
const PROP_REACH = 1.3;
const PROP_ARC = 0.5;
const KEPT_PROP_ARC = 0.25;
/** A small thing is looked for round a spot this far (m) ahead of him, where he sets one down. Tuned by feel. */
const THING_AHEAD = 0.6;
/** What a clerk hands him came from this far (m) over the counter: nothing lying on it is taken for it. */
const HANDED_OVER = 1;
/** Kneeling, his hand is this far (m) ahead of him (the `kneel` clip's), where its head should be; standing between these (m) from its head already he does not shuffle. Tuned by feel. */
const PET_AHEAD = 0.45;
const PET_NEAR = 0.35;
const PET_FAR = 0.55;
/** Somebody who lies there is offered a hand within this far (m) and wide of his facing (cosine, and the one shown's), on the floor he stands on (this far (m) over or under his feet at most); he kneels this far (m) from her. Tuned by feel. */
const DOWN_REACH = 1.9;
const DOWN_ARC = 0.2;
const KEPT_DOWN_ARC = -0.1;
const DOWN_FLOOR = 0.7;
const DOWN_KNEEL = 0.75;
/** His hand reaches her this long (s) into the `kneel` clip, and he is up again after this long; on the phone he has said it after this long, and puts it away after this long. Tuned by feel. */
const HAND_S = 0.7;
const HELP_S = 1.3;
const SAID_IT_S = 1.8;
const CALL_S = 3.2;
const CALL_LINES = { person: "There's somebody hurt here. Send an ambulance.", animal: "There's an animal hurt here. Can you come?" } as const;
/** Mostly it was the player who put him down: words for a helper and for him. */
const COP_UP = "All right. I'm up.";
const ON_ITS_WAY = { verb: "On its way", text: "Help is on the way" } as const;
/** The cup is in his other hand this long (s) into the `buy` clip. */
const HANDED_S = 2.85;
const SERVED = "Here you go. On the house.";
const CLUB_GONE = "Hey! That club stays up here!";
const STAND_WORDS = { verb: "Stand", text: "Stand up" } as const;
const SHUT_WORDS = { verb: "Closed", text: "Closed" } as const;
/** What is ordered by another name than the thing in the hand has. */
const ORDERED: Partial<Record<number, string>> = { [HELD.cup]: "a coffee", [HELD.slice]: "a slice of pizza", [HELD.can]: "a can of soda", [HELD.bottle]: "a bottle of beer", [HELD.fries]: "some fries", [HELD.groceries]: "a bag of groceries", [HELD.cone]: "an ice cream cone" };
/** What he orders, in words. */
const orderOf = (id: number): string => ORDERED[id] ?? `a ${heldItem(id).name.toLowerCase()}`;
/** What whoever serves says as he orders, in turn: the thing itself is in his hand only `HANDED_S` after he stands at the counter. */
const TAKEN: readonly ((order: string) => string)[] = [(order) => `${order}, coming up!`, (order) => `${order}? Just a second.`, (order) => `Sure thing. ${order}.`];
/** The words for each thing sold over a counter, made once: they are asked for as often as he looks round. */
const COUNTER_WORDS = Object.fromEntries(
  SOLD.map((id) => {
    const some = orderOf(id);
    return [id, { open: { verb: "Buy", text: `Buy ${some}` }, unattended: { verb: "Take", text: `Take ${some}` }, shut: SHUT_WORDS }];
  }),
) as Record<number, Record<Service, { verb: string; text: string }>>;
/** He stands at the spot within this far (m) and this far (rad) off its heading; past this long (s) something is in his way and he gives up. Tuned by feel. */
const AT_SPOT = 0.12;
const APPROACH_S = 2.5;
/** A walk control already held when he pressed counts as a wish to walk only after this long (s): he runs up to a bench and presses with it still down. */
const HELD_GRACE_S = 1;

const _torso = new THREE.Vector3();
const _spot = { x: 0, z: 0 };
const _prop = new THREE.Vector3();
const _aim = new LookRay();
const _down = { x: 0, y: 0, z: 0 };
const _lying: LyingThing = { id: HELD.none, x: 0, y: 0, z: 0 };

/**
 * What the interact control does on foot in the open world: the nearest thing to act on, and the action under way. While he sits or kneels his walker stays where it is,
 * standing and undrawn, and his figure is drawn in the clip: every hit, shot, arrest and camera reads the same body as ever. Seated he acts on what is in reach of the seat
 * and keeps it; the control gets him up where there is nothing, the jump control always.
 */
export class OnFootInteract {
  readonly talk = new OnFootTalk();
  private readonly coffee = new OnFootCoffee();
  private readonly hands: OnFootHands;
  private readonly host: InteractHost;
  private readonly steer: OnFootSteer;
  private readonly arms: OnFootArms;
  private doing: Doing = "free";
  /** How the police have hold of him (`GRASP`), -1 while they do not. */
  private grasp = -1;
  private kind: TargetKind = "none";
  private index = -1;
  private words: { verb: string; text: string } | null = null;
  private sinceLook = Infinity;
  private bestKind: TargetKind = "none";
  private bestIndex = -1;
  private bestScore = Infinity;
  private seatsOf: readonly Placed[] | null = null;
  private seatsAt: readonly Place[] | null = null;
  private seats: Float64Array = new Float64Array(0);
  /** Where the taken seat's row starts in `seats`. */
  private seat = 0;
  /** The seat he goes to, sits on or gets off (-1: none): what he acts on from it is another thing (`kind`). */
  private sitsOn = -1;
  /** How long (s) his seat has had nothing in reach. */
  private idleFor = 0;
  /** How often he has ordered on his feet: which of `TAKEN` comes next. */
  private orders = 0;
  /** How often he has been served at the counter since he sat down at it. */
  private rounds = 0;
  /** The animal he strokes from his seat (-1: none), and for how much longer (s). */
  private strokes = -1;
  private strokeLeft = 0;
  /** The floor (world y) under him, the way he faces, and, seated, the way he looks and how far down (rad), which is what he picks by (`himself`). */
  private feet = 0;
  private facing = 0;
  private looks = 0;
  private looksDown = 0;
  /** The spot he walks to, and the heading he turns to there before his figure takes over. */
  private goalX = 0;
  private goalZ = 0;
  private firstYaw = 0;
  private arrived = false;
  private elapsed = 0;
  private weapon: WeaponId = "fists";
  /** How whoever he helps lies there (`DOWN`), and whether his hand has reached her or his call is made. */
  private lies: number = DOWN.no;
  private helped = false;
  private heldFor = 0;
  private readonly shape = new ActFigure();
  readonly climb = new OnFootClimb();
  private readonly rest = new OnFootRest();
  /** He is seen from outside, where standing easy shows. */
  isSeen = true;

  constructor(host: InteractHost, steer: OnFootSteer, arms: OnFootArms, hands: OnFootHands) {
    this.host = host;
    this.hands = hands;
    this.steer = steer;
    this.arms = arms;
  }

  /** An action is under way: his walk controls are not his. */
  get busy(): boolean {
    return this.doing !== "free" && this.doing !== "grasped";
  }

  /** He sits: what the control does is done from the seat. */
  get seated(): boolean {
    return this.shape.phase === "seated";
  }

  /** The jump control goes down: true when it is not a leap's, for he is busy; seated it gets him up. */
  takesJump(): boolean {
    if (this.seated || this.shape.dances) this.leave();
    return this.busy;
  }

  /** His figure as it is drawn in his walker's place, null while the walker itself is drawn. */
  figure(): FigurePose | null {
    return this.doing === "figure" || this.doing === "climb" || this.doing === "grasped" ? this.shape.pose : this.rest.drawn ? this.rest.pose : null;
  }

  /** What the others in a room see him do (`DOING`), at the seat, animal, person or place `at`. */
  does(): number {
    if (this.grasp >= 0) return DOING.grasped;
    if (this.doing === "climb") return DOING.climb;
    const { phase } = this.shape;
    const drawn = this.doing === "figure";
    if (this.sitsOn >= 0) return drawn && (phase === "stepIn" || phase === "sitDown" || phase === "seated") ? DOING.sit : DOING.claim;
    if (!drawn || phase !== "clip") return DOING.none;
    if (this.shape.dances) return DOING.dance;
    if (this.kind === "down") return this.lies === DOWN.hurt ? DOING.phone : DOING.helpUp;
    return this.kind === "animal" ? DOING.pet : DOING.buy;
  }

  get at(): number {
    return this.grasp >= 0 ? this.grasp : this.sitsOn >= 0 ? this.sitsOn : this.shape.dances ? 0 : this.index;
  }

  /** One frame of `dt` s in the hands of the police, `how` (`GRASP`): drawn as they have him (`follow`) while he is on his feet, whatever he was doing over. */
  grasped(how: number, dt: number): void {
    const { ragdolls } = this.host;
    this.rest.end(ragdolls);
    this.grasp = how;
    this.talk.hush();
    this.setLoadDown();
    this.hands.frame(dt);
    const { walker } = ragdolls;
    if (this.doing !== "grasped" || walker.state !== "stand") this.finish();
    if (walker.state !== "stand" || !ragdolls.walkerTorso(_torso)) return;
    if (this.doing !== "grasped") ragdolls.showWalker(false);
    this.doing = "grasped";
  }

  /** The bodies' world has gone `dt` s on: whom the police have in their hands is drawn where his body is now, where the camera takes it from too. */
  follow(dt: number): void {
    const { ragdolls } = this.host;
    if (this.doing !== "grasped" || !ragdolls.walkerTorso(_torso)) return;
    const { walker } = ragdolls;
    this.shape.grasp(this.grasp === GRASP.cuffed, _torso.x, walker.floor.level, _torso.z, walker.facing, dt);
    this.shape.holds(this.hands.held, this.hands.use);
  }

  /** He is out of their hands. */
  letGo(): void {
    this.grasp = -1;
    if (this.doing === "grasped") this.finish();
  }

  /** Fire goes down: what is in his hands has it (`OnFootHands.fire`, thrown with `throws`), seated too; else it is spent while he sits or gets up off his knee; on his feet it ends what he does and the weapon has it. */
  use(throws: boolean): boolean {
    this.rest.end(this.host.ragdolls);
    if (this.doing === "grasped") return this.hands.fire(throws);
    if ((this.seated || this.figure() === null) && this.hands.fire(throws)) return true;
    if (this.shape.phase === "clip") this.leave();
    if (this.figure() !== null) return true;
    this.finish();
    return false;
  }

  /** How far (m) sitting or kneeling has brought his torso down. */
  eyeDrop(): number {
    return this.shape.drop();
  }

  /** The interact control goes down: the action under way ends, else the nearest thing is acted on, from a seat too. Both hands full it does nothing. */
  press(): void {
    if (this.hands.load.index >= 0 || this.grasp >= 0) return;
    this.rest.end(this.host.ragdolls);
    if (this.doing === "climb") {
      this.leaveLadder();
      return;
    }
    const { seated } = this;
    if (this.doing === "free" || seated) this.look();
    if (seated ? this.kind === "none" : this.busy && this.doing !== "talk") {
      if (!seated || this.idleFor > JUST_GONE_S) this.leave();
      return;
    }
    if (this.kind === "seat") this.goSit(this.index * SEAT.FLOATS);
    else if (this.kind === "person") this.speak();
    else if (this.kind === "animal") this.goPet();
    else if (this.kind === "counter") this.goBuy();
    else if (this.kind === "prop") this.lift();
    else if (this.kind === "thing") this.pickUp();
    else if (this.kind === "ladder") this.goClimb();
    else if (this.kind === "down") this.goHelp();
    if (!seated) return;
    // A thing in his hand has put his weapon away: he did not reach for another one, which gets him up.
    this.weapon = this.arms.weapon;
    this.sinceLook = Infinity;
  }

  /** The dance control: standing still with nothing else to do he dances where he stands; pressed again he stops, as he does for any wish to move (`hold`). */
  dance(): void {
    if (this.shape.dances) {
      this.leave();
      return;
    }
    const { ragdolls } = this.host;
    const { city } = this.host.people();
    if (this.doing !== "free" || this.hands.load.index >= 0 || this.steer.wantsToWalk() || ragdolls.walker.state !== "stand" || city === null || !this.himself()) return;
    this.rest.end(ragdolls);
    this.kind = "none";
    this.begin();
    this.takesOver(ragdolls.walker.facing);
    this.shape.dance(city.crowdSeconds);
  }

  /** His figure is drawn where his body stands, in its place, on the floor that body stands on. */
  private takesOver(yaw: number): void {
    const { ragdolls } = this.host;
    this.shape.stand(_torso.x, _torso.z, yaw, ragdolls.walker.floor.level);
    ragdolls.showWalker(false);
    this.doing = "figure";
  }

  /** He goes to whoever lies there: down on a knee beside her to help her up or wake her, a step off to phone for her. */
  private goHelp(): void {
    this.lies = this.liesNow();
    if (this.lies === DOWN.no || this.lies === DOWN.called || !this.host.ragdolls.walkerTorso(_torso)) return;
    this.helped = false;
    const dx = _down.x - _torso.x;
    const dz = _down.z - _torso.z;
    const gap = hypot2(dx, dz);
    const near = this.lies === DOWN.hurt || gap <= DOWN_KNEEL ? 0 : (gap - DOWN_KNEEL) / gap;
    this.goTo(_torso.x + near * dx, _torso.z + near * dz, detAtan2(dx, dz));
  }

  /** How the one he acts on lies there (`DOWN`), and where into `_down`. */
  private liesNow(): number {
    return this.host.people().downed?.at(this.index, _down) ?? DOWN.no;
  }

  /** Down beside her, or on the phone: his hand reaches her, or his call is made, and then he gets up. */
  private helping(): void {
    const { clock } = this.shape.pose;
    const calls = this.lies === DOWN.hurt;
    if (!this.helped && clock >= (calls ? SAID_IT_S : HAND_S)) {
      this.helped = true;
      // A guest's host has done it by then, so she lies another way already: the guest still says and hears what goes with it.
      if (this.host.guest() || this.liesNow() === this.lies) this.giveHelp();
    }
    if (clock >= (calls ? CALL_S : HELP_S)) this.leave();
  }

  private giveHelp(): void {
    const people = this.host.people();
    const { downed, city } = people;
    if (downed === null || city === null) return;
    const isAnimal = downed.isAnimal(this.index);
    if (this.lies === DOWN.hurt) {
      this.talk.hear("You", isAnimal ? CALL_LINES.animal : CALL_LINES.person);
      downed.callFor(this.index);
      return;
    }
    if (this.index < city.poses.count && !isAnimal) this.talk.tell(people, city, this.index, helpedLine(this.index, this.lies === DOWN.asleep, people.didHarm), _torso.x, _torso.z, 0);
    else if (downed.isCop(this.index)) this.talk.hear("Officer", COP_UP);
    downed.helpUp(this.index, this.host.ownCar());
  }

  /** He takes hold of the ladder: his figure climbs it and his body goes with it. */
  private goClimb(): void {
    const { ragdolls } = this.host;
    const way = this.host.people().ways[this.index];
    if (way === undefined || !ragdolls.walkerTorso(_torso)) return;
    this.finish();
    const yaw = ragdolls.walker.facing;
    this.climb.begin(way, _torso.x, feetUnder(_torso), _torso.z, yaw);
    this.shape.stand(_torso.x, _torso.z, yaw, feetUnder(_torso));
    this.shape.holds(HELD.none, 0);
    this.doing = "climb";
    ragdolls.showWalker(false);
    this.hangOn();
  }

  /** Cuffed, he climbs down way `way` with no say in it (`comesDown`). */
  climbDown(way: number): void {
    this.letGo();
    this.index = way;
    this.goClimb();
  }

  /** A frame of that climb: true while he is on the ladder. */
  comesDown(dt: number): boolean {
    if (this.doing !== "climb") return false;
    const { walker } = this.host.ragdolls;
    const holding = walker.state === "climb" && this.climb.step(dt, -1, 0, false);
    if (walker.state === "climb") this.hangOn();
    if (holding) return true;
    walker.stepOff();
    this.finish();
    return false;
  }

  /** His figure and his body where the climb has him. */
  private hangOn(): void {
    const { at, way } = this.climb;
    this.shape.hang(way!, at.x, at.feet, at.z, at.yaw);
    this.host.ragdolls.walker.hang(at.x, at.feet + TORSO_ABOVE_FEET, at.z, at.yaw);
  }

  /** Off onto the landing beside him, else he lets go and falls. */
  private leaveLadder(): void {
    const { climb } = this;
    if (climb.landing() >= 0) climb.toLanding();
    else if (!climb.inShaft()) {
      this.host.ragdolls.walker.fall(0, 0);
      this.finish();
    }
  }

  private carryClimbOn(dt: number): boolean {
    const { walker } = this.host.ragdolls;
    if (walker.state !== "climb") {
      this.finish();
      return false;
    }
    const push = this.steer.pushed();
    const holding = this.climb.step(dt, push.forward, push.strafe, push.sprint);
    this.hangOn();
    if (!holding) {
      walker.stepOff();
      this.finish();
    }
    return true;
  }

  /** The small thing before him is in his hand, with what he left in it if he put it there himself. */
  private pickUp(): void {
    if (this.seated) this.shape.lookAt(_lying.x, _lying.z, GLANCE_S);
    else this.finish();
    this.sinceLook = Infinity;
    _prop.set(_lying.x, _lying.y, _lying.z);
    this.hands.take(_lying.id, this.hands.leftOf(_lying.id, _prop));
    this.host.thingTaken(_prop);
  }

  /** The bin or news box he faces comes up into both his hands: a guest's once the host has given it to him. */
  private lift(): void {
    this.finish();
    this.sinceLook = Infinity;
    if (!this.host.guest()) {
      this.hands.lift(this.index);
      return;
    }
    this.hands.wield(HELD.none);
    this.host.askLoad(this.index);
  }

  /** Guest: his hands have what the host says they have. */
  private followHost(): void {
    const given = this.host.givenLoad();
    const { load } = this.hands;
    if (load.index < 0 && given >= 0) {
      this.finish();
      this.hands.lift(given);
    } else if (load.index >= 0 && !load.lowering && load.index !== given) load.lose();
  }

  /** What the control does now, for the prompt and the touch button. */
  act(): FootHud["act"] {
    // The seat itself is what he last acted on until he first looks round from it.
    if (this.seated) return this.kind === "seat" ? STAND_WORDS : (this.words ?? STAND_WORDS);
    if (this.doing === "climb") {
      if (this.climb.landing() >= 0) return { verb: "Step off", text: "Step off onto the landing" };
      return this.climb.inShaft() ? null : { verb: "Let go", text: "Let go" };
    }
    const { words } = this;
    if (this.hands.load.index >= 0) return null;
    return (this.doing === "free" || this.doing === "talk") && words !== null ? { verb: words.verb, text: words.text } : null;
  }

  /** One frame on foot: looks round while he is free, else carries the action on. True while his walk controls are not his. */
  hold(dt: number): boolean {
    this.talk.frame(dt);
    if (this.himself()) this.talk.notice(this.host.people(), _torso.x, this.feet, _torso.z, this.eyeDrop(), dt);
    this.hands.frame(dt);
    if (this.hands.golf.takeStray()) this.callAfter();
    if (this.host.guest()) this.followHost();
    this.rest.frame(dt, this.isIdle(), this.host.ragdolls);
    if (!this.host.ragdolls.walker.up) this.hands.drop();
    if (this.hands.load.index >= 0) return false;
    if (this.doing === "free") {
      this.sinceLook += dt;
      if (this.sinceLook >= 1 / FIND_HZ) this.look();
      return false;
    }
    if (this.doing === "climb") return this.carryClimbOn(dt);
    if (this.host.ragdolls.walker.state !== "stand") {
      this.finish();
      return false;
    }
    if (this.walkAsked(dt) || this.arms.aiming || this.arms.weapon !== this.weapon || this.seatGone()) this.leave();
    if (this.seated) this.sitThere(dt);
    this.carryOn(dt);
    this.shape.holds(this.hands.held, this.hands.use);
    return this.busy;
  }

  /** One frame in his seat: he looks round for what is in reach of it, and an animal is let be once he has stroked it. */
  private sitThere(dt: number): void {
    this.sinceLook += dt;
    if (this.sinceLook >= 1 / FIND_HZ) this.look();
    this.idleFor = this.kind === "none" ? this.idleFor + dt : 0;
    if (this.strokes < 0) return;
    this.strokeLeft -= dt;
    if (this.strokeLeft <= 0 || !this.atRest(this.strokes)) this.letBe();
  }

  /** His hand is off the animal he stroked from his seat. */
  private letBe(): void {
    if (this.strokes >= 0) this.host.people().pet(this.strokes, 0, this.shape.pose.x, this.shape.pose.z, false);
    this.strokes = -1;
  }

  /** He stands there with nothing in his hands and nothing asked of him. */
  private isIdle(): boolean {
    const { walker } = this.host.ragdolls;
    return this.isSeen && this.doing === "free" && !this.steer.wantsToWalk() && walker.state === "stand" && walker.strength >= 1 && !this.arms.aiming && this.arms.weapon === "fists" && this.hands.held === HELD.none && this.hands.load.index < 0;
  }

  /** The seat he sits on, or is on his way to, is another player's, or its bench has been knocked off its spot. */
  private seatGone(): boolean {
    if (this.sitsOn < 0) return false;
    if (this.host.people().seatTaken(this.sitsOn)) return true;
    const prop = this.seats[this.seat + SEAT.prop]!;
    return prop >= 0 && this.host.propKnocked(prop);
  }

  /** He has gone off with one of the range's clubs: whoever runs it calls after him. */
  private callAfter(): void {
    const people = this.host.people();
    const keeper = people.rangeKeeper();
    if (people.city !== null && keeper >= 0 && this.himself()) this.talk.tell(people, people.city, keeper, CLUB_GONE, _torso.x, _torso.z, this.eyeDrop());
  }

  /** He is not on foot in the open world any more: whatever he was doing is over, and nobody speaks to him. What is in one hand waits for him to get out of his car, but not in another scene. */
  release(): void {
    this.hands.golf.leave();
    this.finish();
    this.rest.end(this.host.ragdolls);
    this.talk.hush();
    this.setLoadDown();
    if (this.host.people().city === null) this.hands.clear();
  }

  /** What fills both his hands is set down, one the host has yet to give him given back. */
  private setLoadDown(): void {
    if (this.hands.load.index >= 0) {
      this.hands.setDown();
      // His hands take it the rest of the way down while he still stands at the car's door.
      if (!this.host.ragdolls.walker.active) this.hands.load.land();
    } else if (this.host.guest()) this.host.giveBackLoad();
  }

  /** What he was doing is over this instant, his own body drawn again. */
  private finish(): void {
    if (this.doing === "free") return;
    if (this.figure() !== null) this.host.ragdolls.showWalker(true);
    if (this.host.ragdolls.walker.state === "climb") this.host.ragdolls.walker.stepOff();
    this.climb.end();
    this.letBe();
    this.sitsOn = -1;
    this.shape.end();
    this.doing = "free";
    this.sinceLook = Infinity;
  }

  /** The way out of the action: at once while his own body is drawn, else his figure's. */
  private leave(): void {
    if (this.doing !== "figure") {
      this.finish();
      return;
    }
    const { shape } = this;
    this.letBe();
    if (this.kind === "animal" && shape.phase === "clip") this.host.people().pet(this.index, 0, shape.pose.x, shape.pose.z, false);
    shape.leave();
  }

  /** Whether he asks to walk: a control pressed since the action began, or held through `HELD_GRACE_S` of it. */
  private walkAsked(dt: number): boolean {
    if (!this.steer.wantsToWalk()) {
      this.heldFor = HELD_GRACE_S;
      return false;
    }
    this.heldFor += dt;
    return this.heldFor >= HELD_GRACE_S;
  }

  private carryOn(dt: number): void {
    const { shape } = this;
    const { ragdolls } = this.host;
    if (this.doing === "approach") {
      this.approach(dt);
      return;
    }
    if (this.doing === "talk") {
      this.converse(dt);
      return;
    }
    if (this.doing === "free") return;
    ragdolls.walker.command = 0;
    ragdolls.walker.heading = shape.pose.yaw;
    if (ragdolls.walkerTorso(_torso)) {
      shape.homeX = _torso.x;
      shape.homeZ = _torso.z;
    }
    shape.dt = dt;
    shape.step();
    if (!shape.active) this.finish();
    else if (shape.phase !== "clip" || shape.dances) return;
    else if (this.kind === "counter") this.buying();
    else if (this.kind === "down") this.helping();
    else if (shape.pose.clock >= PET_S || !this.atRest(this.index)) this.leave();
  }

  /** The clip at the counter: what he buys is in his hand when it comes to that, and the clerk says so. */
  private buying(): void {
    if (!this.hands.full && this.shape.pose.clock >= HANDED_S) this.served();
  }

  private served(): void {
    this.hands.take(this.coffee.thing);
    this.host.thingTaken(_prop.set(this.coffee.x, this.coffee.top + HANDED_OVER, this.coffee.z));
    this.clerkSays(SERVED);
  }

  /** Whoever serves turns to him, and says `line` if there is one. */
  private clerkSays(line: string | null): void {
    const people = this.host.people();
    if (people.city === null || this.coffee.clerk < 0 || !this.himself()) return;
    if (line === null) this.talk.face(people, people.city, this.coffee.clerk, _torso.x, _torso.z, this.eyeDrop());
    else this.talk.tell(people, people.city, this.coffee.clerk, line, _torso.x, _torso.z, this.eyeDrop());
  }

  /** He steps up to the counter for what it has there, or has it handed to him on his stool, and takes it himself with nobody serving: it costs nothing, there is no money in the game. */
  private goBuy(): void {
    const { coffee } = this;
    if (coffee.service === "shut") return;
    if (this.seated) {
      this.shape.lookAt(coffee.x + detSin(coffee.yaw), coffee.z + detCos(coffee.yaw), GLANCE_S);
      this.rounds++;
      this.served();
      return;
    }
    this.hands.wield(HELD.none);
    const order = orderOf(coffee.thing).replace(/^an? /, "One ").replace(/^some/, "Some");
    this.clerkSays(TAKEN[this.orders++ % TAKEN.length]!(order));
    this.goTo(coffee.x, coffee.z, coffee.yaw);
  }

  /** She says her line; standing still he turns to her, seated his head does, walking he hears it as he goes. */
  private speak(): void {
    const { weapon } = this.arms;
    if (!this.himself()) return;
    if (this.host.people().canCallParty(this.index)) {
      this.talk.askParty(this.host.people(), this.index, _torso.x, _torso.z, this.eyeDrop());
      this.words = this.wordsOf(this.kind);
    } else this.talk.speak(this.host.people(), this.index, _torso.x, _torso.z, this.eyeDrop(), weapon !== "fists" && weapon !== "hook", this.hands.held === HELD.cup);
    if (this.seated) {
      if (this.host.people().personSpot(this.index, _spot)) this.shape.lookAt(_spot.x, _spot.z, TALK_S);
      return;
    }
    if (this.steer.wantsToWalk()) return;
    this.doing = "talk";
    this.begin();
  }

  private begin(): void {
    this.elapsed = 0;
    this.heldFor = 0;
    this.weapon = this.arms.weapon;
  }

  /** He faces her, and walks beside her while she walks on. */
  private converse(dt: number): void {
    const { ragdolls } = this.host;
    const { walker } = ragdolls;
    this.elapsed += dt;
    if (this.elapsed > TALK_S || !this.host.people().personSpot(this.index, _spot) || !ragdolls.walkerTorso(_torso)) {
      this.finish();
      return;
    }
    const dx = _spot.x - _torso.x;
    const dz = _spot.z - _torso.z;
    walker.heading = detAtan2(dx, dz);
    walker.command = Math.max(0, Math.min(WALK_SPEED, TALK_CLOSE_RATE * (hypot2(dx, dz) - TALK_GAP)));
  }

  private goSit(row: number): void {
    const { seats } = this;
    const dx = seats[row + SEAT.standX]! - seats[row + SEAT.walkX]!;
    const dz = seats[row + SEAT.standZ]! - seats[row + SEAT.walkZ]!;
    this.seat = row;
    this.rounds = 0;
    this.idleFor = Infinity;
    this.sitsOn = this.index;
    this.sinceLook = Infinity;
    this.goTo(seats[row + SEAT.walkX]!, seats[row + SEAT.walkZ]!, hypot2(dx, dz) > SHUFFLE_M ? detAtan2(dx, dz) : seats[row + SEAT.yaw]!);
  }

  /** He goes to kneel with his hand on the animal's head, from in front of it or beside it; seated he strokes it from where he is. */
  private goPet(): void {
    const { city } = this.host.people();
    if (city === null || !this.himself()) return;
    if (this.seated) {
      // His hand is on it already.
      if (this.strokes === this.index) return;
      this.letBe();
      this.strokes = this.index;
      this.strokeLeft = PET_S;
      this.shape.lookAt(animalPoses(city, this.index).x[animalRow(city, this.index)]!, animalPoses(city, this.index).z[animalRow(city, this.index)]!, PET_S);
      this.stroke();
      return;
    }
    const poses = animalPoses(city, this.index);
    const row = animalRow(city, this.index);
    const facing = poses.yaw[row]!;
    const { ahead } = sittingHead(ANIMAL_SHAPES[poses.look[row]! >>> LOOK.speciesShift]!);
    const headX = poses.x[row]! + ahead * detSin(facing);
    const headZ = poses.z[row]! + ahead * detCos(facing);
    const from = wrapAngle(detAtan2(_torso.x - headX, _torso.z - headZ) - facing);
    const gap = hypot2(_torso.x - headX, _torso.z - headZ);
    if (Math.abs(from) <= Math.PI / 2 && gap > PET_NEAR && gap < PET_FAR) {
      this.goTo(_torso.x, _torso.z, detAtan2(headX - _torso.x, headZ - _torso.z));
      return;
    }
    const side = facing + Math.max(-Math.PI / 2, Math.min(Math.PI / 2, from));
    this.goTo(headX + PET_AHEAD * detSin(side), headZ + PET_AHEAD * detCos(side), wrapAngle(side + Math.PI));
  }

  /** His own body walks to (x, z) and turns to `yaw` there. */
  private goTo(x: number, z: number, yaw: number): void {
    this.goalX = x;
    this.goalZ = z;
    this.firstYaw = yaw;
    this.doing = "approach";
    this.arrived = false;
    this.begin();
  }

  /** His own body walks to the spot and turns; then his figure takes over where it stands. */
  private approach(dt: number): void {
    const { ragdolls } = this.host;
    const { walker } = ragdolls;
    this.elapsed += dt;
    if (this.elapsed > APPROACH_S || (this.kind === "animal" && !this.atRest(this.index)) || (this.kind === "down" && this.liesNow() !== this.lies)) {
      this.finish();
      return;
    }
    if (!this.arrived) this.arrived = this.steer.walkOver(this.goalX, this.goalZ, AT_SPOT);
    if (!this.arrived) return;
    walker.command = 0;
    walker.heading = this.firstYaw;
    if (Math.abs(wrapAngle(walker.facing - this.firstYaw)) > FACED || !ragdolls.walkerTorso(_torso)) return;
    const { shape } = this;
    this.takesOver(walker.facing);
    if (this.kind === "counter") {
      shape.buy(this.coffee.top);
      this.clerkSays(null);
    } else if (this.kind === "down") {
      if (this.lies === DOWN.hurt) shape.phone(this.firstYaw);
      else shape.kneel(this.firstYaw);
    } else if (this.kind === "animal") {
      shape.kneel(this.firstYaw);
      this.stroke();
    } else shape.sit(this.seats, this.seat);
  }

  /** His hand is on the animal, with whatever is in it for it. */
  private stroke(): void {
    const people = this.host.people();
    const { held } = this.hands;
    const { pose } = this.shape;
    people.pet(this.index, PET_S, pose.x, pose.z, likesHand(this.speciesOf(this.index) === SPECIES.dog, this.index, people.city!.crowdSeconds, held));
    people.feedAnimal(this.index, held);
  }

  /** Whether animal `civilian` is still at rest, to be petted. */
  private atRest(civilian: number): boolean {
    const { city } = this.host.people();
    if (city === null) return false;
    const poses = animalPoses(city, civilian);
    const row = animalRow(city, civilian);
    return poses.shown[row] === 1 && poses.speed[row] === 0;
  }

  private speciesOf(civilian: number): number {
    const { city } = this.host.people();
    return city === null ? 0 : animalPoses(city, civilian).look[animalRow(city, civilian)]! >>> LOOK.speciesShift;
  }

  /** What to do with animal `civilian`: a dog with a name is called by it, and food in his hand is for it; not a guest's in a seat, of whom the host hears only that he sits. */
  private animalWords(civilian: number): { verb: string; text: string } {
    const { city } = this.host.people();
    const verb = heldItem(this.hands.held).use === "eat" && !(this.seated && this.host.guest()) ? "Feed" : "Pet";
    return { verb, text: `${verb} ${city === null ? "it" : this.animalName(city, civilian)}` };
  }

  private animalName(city: CivilianCrowd, civilian: number): string {
    if (civilian >= city.poses.count) return dogName(city.state.dogs.get(animalRow(city, civilian), DOG.name));
    return this.speciesOf(civilian) === SPECIES.dog ? "the dog" : "the cat";
  }

  /** What to do for whoever lies there. */
  private downWords(): { verb: string; text: string } | null {
    const { downed, city } = this.host.people();
    if (downed === null || city === null) return null;
    const how = this.liesNow();
    const isAnimal = downed.isAnimal(this.index);
    if (how === DOWN.called) return ON_ITS_WAY;
    if (how === DOWN.hurt) return { verb: "Call", text: isAnimal ? "Call the vet" : "Call an ambulance" };
    const verb = how === DOWN.asleep ? "Wake" : "Help";
    return how === DOWN.no ? null : { verb, text: `${verb} ${isAnimal ? this.animalName(city, this.index) : downed.nameOf(this.index)} up` };
  }

  /** Where he is as he is drawn (his chest into `_torso`), facing and looking where: on his feet all one with his walker, in his seat his figure's, and he looks where the camera does while that is no farther round than his head goes; it rests a little above him, which is no look down. False: he is not out. */
  private himself(): boolean {
    const { walker } = this.host.ragdolls;
    if (!this.seated) {
      if (!this.host.ragdolls.walkerTorso(_torso)) return false;
      this.feet = feetUnder(_torso);
      this.facing = walker.facing;
      return true;
    }
    const { pose } = this.shape;
    _torso.set(pose.x, pose.surfaceY + SEATED_CHEST_HEIGHT, pose.z);
    this.feet = pose.feetY;
    this.facing = pose.yaw;
    this.host.aimRay(true, _aim);
    const view = detAtan2(_aim.dirX, _aim.dirZ);
    const isAhead = detCos(view - pose.yaw) > SEATED_ARC;
    this.looks = isAhead ? view : pose.yaw;
    this.looksDown = isAhead ? Math.max(0, detAtan2(-_aim.dirY, hypot2(_aim.dirX, _aim.dirZ)) - REST_PITCH) : 0;
    return true;
  }

  /** The thing he can act on that he faces most squarely becomes the target; the one he has is kept until another is clearly better (`offer`). From a seat: what its reach has, picked by where he looks. */
  private look(): void {
    const { ragdolls } = this.host;
    const { seated } = this;
    this.sinceLook = 0;
    this.bestKind = "none";
    this.bestIndex = -1;
    this.bestScore = Infinity;
    if (ragdolls.walker.state === "stand" && this.himself()) {
      const gap = isTasted(this.hands.held) ? Infinity : this.coffee.look(this.host.people(), _torso, this.facing, seated ? this.rounds : -1);
      // Its whole length is before him, so the clerk behind it, whom he may face more squarely than its middle, does not take the prompt; from a stool he looks aside to whoever sits there.
      if (gap < Infinity) this.offer("counter", this.coffee.shop, gap, COUNTER_REACH, seated ? this.offFacing(detSin(this.coffee.yaw), detCos(this.coffee.yaw)) : 0);
      if (!seated) {
        this.lookAtSeats();
        this.lookAtLadders();
        this.lookAtProps();
        this.lookAtDowned();
      }
      this.lookAtPeople();
      this.lookAtDogs();
      this.lookAtThings();
    }
    this.settle();
  }

  /** The target is the best thing found. */
  private settle(): void {
    // These words change while the target stays: a counter's clerk comes, its hours end; the ambulance is called; the cook has said yes.
    if (this.bestKind === this.kind && this.bestIndex === this.index && this.kind !== "counter" && this.kind !== "down" && this.kind !== "person") return;
    this.kind = this.bestKind;
    this.index = this.bestIndex;
    this.words = this.wordsOf(this.kind);
  }

  private wordsOf(kind: TargetKind): { verb: string; text: string } | null {
    if (kind === "seat") return { verb: "Sit", text: "Sit" };
    if (kind === "ladder") return { verb: "Climb", text: _torso.y > this.host.people().ways[this.index]!.top ? "Climb down" : "Climb the ladder" };
    if (kind === "counter") return COUNTER_WORDS[this.coffee.thing]![this.coffee.service];
    if (kind === "prop") return { verb: "Pick up", text: this.hands.load.textOf(this.index) };
    if (kind === "thing") return { verb: "Pick up", text: `Pick up the ${heldItem(this.index).name.toLowerCase()}` };
    if (kind === "animal") return this.animalWords(this.index);
    if (kind === "down") return this.downWords();
    const { city } = this.host.people();
    if (kind === "person" && city !== null && this.host.people().canCallParty(this.index)) return { verb: "Ask", text: `Ask ${residentFirstName(city.state, this.index)} for another party` };
    return kind === "person" && city !== null ? { verb: "Talk", text: `Talk to ${residentFirstName(city.state, this.index)}` } : null;
  }

  /** Whether the control is better spent on a car's door at (dx, dz) from him, `gap` m off, than on what he would act on; `kept`: it was a moment ago. */
  yieldsTo(dx: number, dz: number, gap: number, kept: boolean): boolean {
    if (this.busy && this.doing !== "talk") return false;
    return this.hands.load.index >= 0 || this.words === null || this.offFacing(dx, dz) + OFF_PER_M * gap - (kept ? KEEP_RAD : 0) < this.bestScore;
  }

  /** Something `gap` m away and `off` rad off his facing, within `reach` m. */
  private offer(kind: TargetKind, index: number, gap: number, reach: number, off: number): void {
    const kept = kind === this.kind && index === this.index;
    const score = this.seated ? off - (kept ? KEEP_SEATED_RAD : 0) : off + OFF_PER_M * gap - (kept ? KEEP_RAD : 0);
    if (gap > (kept ? reach + KEEP_M : reach) || score >= this.bestScore) return;
    this.bestKind = kind;
    this.bestIndex = index;
    this.bestScore = score;
  }

  /** How far (rad) off his facing the way (dx, dz) is; seated how far off where he looks, up and down too, for what is `under` m below his eyes: ahead is who sits there, down is the glass before him. */
  private offFacing(dx: number, dz: number, under = 0): number {
    if (!this.seated) return Math.abs(wrapAngle(detAtan2(dx, dz) - this.host.ragdolls.walker.facing));
    return Math.abs(wrapAngle(detAtan2(dx, dz) - this.looks)) + Math.abs(this.looksDown - detAtan2(under, hypot2(dx, dz)));
  }

  /** How far (m) his eyes are over world height `y`. */
  private eyesOver(y: number): number {
    return _torso.y + EYES_OVER_CHEST - y;
  }

  private lookAtPeople(): void {
    const people = this.host.people();
    const crowd = people.city;
    if (crowd === null) return;
    const { poses } = crowd;
    const { seated } = this;
    const ahead = detCos(this.facing);
    const aside = detSin(this.facing);
    const far = PERSON_REACH + KEEP_M;
    for (let civilian = 0; civilian < poses.count; civilian++) {
      if (Math.abs(poses.x[civilian]! - _torso.x) > far + BODY_STRAY || Math.abs(poses.z[civilian]! - _torso.z) > far + BODY_STRAY) continue;
      const animal = poses.look[civilian]! >>> LOOK.speciesShift !== SPECIES.person;
      if (!(animal ? this.atRest(civilian) : wouldTalk(crowd, civilian)) || !people.personSpot(civilian, _spot)) continue;
      const dx = _spot.x - _torso.x;
      const dz = _spot.z - _torso.z;
      const gap = hypot2(dx, dz);
      const chest = poses.feetY[civilian]! + CHEST_HEIGHT * (animal ? 1 : sizeOf(poses, civilian));
      const kept = (this.kind === "person" || this.kind === "animal") && this.index === civilian;
      const arc = seated ? SEATED_ARC : animal ? (kept ? KEPT_ANIMAL_ARC : ANIMAL_ARC) : kept ? KEPT_ARC : PERSON_ARC;
      if (gap > far || Math.abs(chest - _torso.y) > SAME_FLOOR || dx * aside + dz * ahead < arc * gap) continue;
      if (animal && Math.abs(poses.feetY[civilian]! - this.feet) > ANIMAL_FLOOR) continue;
      if (people.wallBetween(_torso.x, _torso.y, _torso.z, _spot.x, chest, _spot.z)) continue;
      if (animal) this.offer("animal", civilian, gap, ANIMAL_REACH, this.offFacing(dx, dz, this.eyesOver(poses.feetY[civilian]!)));
      else this.offer("person", civilian, gap, PERSON_REACH, this.offFacing(dx, dz));
    }
  }

  /** The dogs that are no residents, on the street as they always are: numbered after the residents. */
  private lookAtDogs(): void {
    const people = this.host.people();
    const crowd = people.city;
    if (crowd === null || this.feet > ANIMAL_FLOOR) return;
    const { x, z, count } = crowd.dogs.poses;
    const { facing } = this;
    for (let dog = 0; dog < count; dog++) {
      const dx = x[dog]! - _torso.x;
      const dz = z[dog]! - _torso.z;
      const gap = hypot2(dx, dz);
      const index = crowd.poses.count + dog;
      if (gap > ANIMAL_REACH + KEEP_M || !this.atRest(index)) continue;
      const arc = this.seated ? SEATED_ARC : this.kind === "animal" && this.index === index ? KEPT_ANIMAL_ARC : ANIMAL_ARC;
      if (dx * detSin(facing) + dz * detCos(facing) < arc * gap || people.wallBetween(_torso.x, _torso.y, _torso.z, x[dog]!, _torso.y, z[dog]!)) continue;
      this.offer("animal", index, gap, ANIMAL_REACH, this.offFacing(dx, dz, this.eyesOver(this.feet)));
    }
  }

  /** Whoever lies on the floor he stands on, before him: down, hurt or asleep. */
  private lookAtDowned(): void {
    const people = this.host.people();
    const { downed } = people;
    if (downed === null) return;
    const { facing } = this.host.ragdolls.walker;
    const feet = feetUnder(_torso);
    const { count } = downed;
    for (let who = 0; who < count; who++) {
      if (downed.at(who, _down) === DOWN.no) continue;
      const dx = _down.x - _torso.x;
      const dz = _down.z - _torso.z;
      const gap = hypot2(dx, dz);
      const arc = this.kind === "down" && this.index === who ? KEPT_DOWN_ARC : DOWN_ARC;
      if (gap > DOWN_REACH + KEEP_M || Math.abs(_down.y - feet) > DOWN_FLOOR || dx * detSin(facing) + dz * detCos(facing) < arc * gap) continue;
      if (people.wallBetween(_torso.x, _torso.y, _torso.z, _down.x, _torso.y, _down.z)) continue;
      this.offer("down", who, gap, DOWN_REACH, this.offFacing(dx, dz));
    }
  }

  /** A small thing lying before him, while the hand it would go into has no other in it. */
  private lookAtThings(): void {
    const x = _torso.x + THING_AHEAD * detSin(this.facing);
    const z = _torso.z + THING_AHEAD * detCos(this.facing);
    if (this.hands.full || !this.host.lyingNear(x, z, this.feet, _lying)) return;
    if (this.host.people().wallBetween(_torso.x, _torso.y, _torso.z, _lying.x, _torso.y, _lying.z)) return;
    const dx = _lying.x - _torso.x;
    const dz = _lying.z - _torso.z;
    this.offer("thing", _lying.id, hypot2(dx, dz), PROP_REACH, this.offFacing(dx, dz, this.eyesOver(_lying.y)));
  }

  private lookAtProps(): void {
    const { load } = this.hands;
    const loads = load.liftable();
    const feet = feetUnder(_torso);
    for (let at = 0; at < loads.length; at++) {
      const index = loads[at]!;
      if (this.host.loadTaken(index) || !load.spot(index, _prop)) continue;
      const dx = _prop.x - _torso.x;
      const dz = _prop.z - _torso.z;
      const gap = hypot2(dx, dz);
      if (gap > PROP_REACH + KEEP_M || Math.abs(_prop.y - feet) > LOAD_FLOOR) continue;
      const off = this.offFacing(dx, dz);
      const kept = this.kind === "prop" && this.index === index;
      if (detCos(off) < (kept ? KEPT_PROP_ARC : PROP_ARC) || this.host.people().wallBetween(_torso.x, _torso.y, _torso.z, _prop.x, _torso.y, _prop.z)) continue;
      this.offer("prop", index, gap, PROP_REACH, off);
    }
  }

  /** The seats' rows, read from the course's placements and the city's places once. */
  seatRows(): Float64Array {
    const placed = this.host.props();
    const { places } = this.host.people();
    if (this.seatsOf !== placed || this.seatsAt !== places) {
      this.seatsOf = placed;
      this.seatsAt = places;
      this.seats = citySeats(placed, places);
    }
    return this.seats;
  }

  private lookAtLadders(): void {
    const { ways } = this.host.people();
    const feet = feetUnder(_torso);
    for (let at = 0; at < ways.length; at++) {
      const way = ways[at]!;
      if (Math.abs(way.x - _torso.x) > LADDER_NEAR || Math.abs(way.z - _torso.z) > LADDER_NEAR) continue;
      this.offer("ladder", at, OnFootClimb.gapTo(way, _torso.x, feet, _torso.z), LADDER_REACH, this.offFacing(way.x - _torso.x, way.z - _torso.z));
    }
  }

  private lookAtSeats(): void {
    const seats = this.seatRows();
    for (let row = 0; row < seats.length; row += SEAT.FLOATS) {
      const dx = _torso.x - seats[row + SEAT.walkX]!;
      const dz = _torso.z - seats[row + SEAT.walkZ]!;
      const gap = hypot2(dx, dz);
      if (gap > SEAT_REACH + KEEP_M || Math.abs(_torso.y - seats[row + SEAT.top]!) > SAME_FLOOR) continue;
      const outX = seats[row + SEAT.walkX]! - seats[row + SEAT.standX]!;
      const outZ = seats[row + SEAT.walkZ]! - seats[row + SEAT.standZ]!;
      if (dx * outX + dz * outZ < -SEAT_BEHIND * hypot2(outX, outZ)) continue;
      const prop = seats[row + SEAT.prop]!;
      const people = this.host.people();
      if ((prop >= 0 && this.host.propKnocked(prop)) || people.seatTaken(row / SEAT.FLOATS)) continue;
      if (people.wallBetween(_torso.x, _torso.y, _torso.z, seats[row + SEAT.hipX]!, _torso.y, seats[row + SEAT.hipZ]!)) continue;
      this.offer("seat", row / SEAT.FLOATS, gap, SEAT_REACH, this.offFacing(seats[row + SEAT.hipX]! - _torso.x, seats[row + SEAT.hipZ]! - _torso.z));
    }
  }
}
