import * as THREE from "three";
import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS } from "../ai/civilians/civilian-activity.ts";
import { CAR_DOOR } from "../ai/civilians/civilian-car-door.ts";
import { PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { CHEST_HEIGHT, LOOK, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import type { FootHud } from "../hud/hud-store.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { ANIMAL_SHAPES, sittingHead } from "../present/animal-figure.ts";
import { KNEEL_DROP } from "../present/civilian-anim-clips.ts";
import { HIP_Y } from "../present/civilian-anim-rig.ts";
import { RUN_SPEED, WALK_SPEED } from "../present/walker-locomotion.ts";
import { smoothstep, wrapAngle } from "../present/walker-math.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { SEAT, streetSeats } from "../world/openworld/street-seats.ts";
import type { Placed } from "../world/placements.ts";
import type { OnFootArms, WeaponId } from "./engine-onfoot-arms.ts";
import { type CarryHost, OnFootCarry, setDownSpot } from "./engine-onfoot-carry.ts";
import { COUNTER_REACH, OnFootCoffee, SAME_FLOOR } from "./engine-onfoot-coffee.ts";
import type { OnFootSteer } from "./engine-onfoot-steer.ts";
import { OnFootTalk, type PeopleHere } from "./engine-onfoot-talk.ts";
import { besideDoor } from "./onfoot-doors.ts";
import type { FigurePose } from "./openworld-players.ts";

/** What interacting needs of the on-foot director and the engine. */
type InteractHost = CarryHost & {
  /** Whether this machine is a guest in a room: what stands where is the host's. */
  guest(): boolean;
  people(): PeopleHere;
  /** The cup in his hand falls to the ground from there. */
  dropCup(): void;
};

type TargetKind = "none" | "seat" | "person" | "animal" | "counter" | "prop";
/** `talk` and `approach` are his own body's; in the others his figure is drawn in its place: a seat's from `stepIn` to `stepOut`, else a clip and getting up from it. */
type Doing = "free" | "talk" | "approach" | "stepIn" | "sitDown" | "seated" | "rise" | "stepOut" | "clip" | "straighten";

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
/** A person's body walks up to this far (m) from her spot in the crowd's rows (`openworld-bodies.ts`, `LEASH`). */
const BODY_STRAY = 3;
/** Standing about or walking she can be spoken to, or seated; in a fight, a car's door, cuffs or a call she cannot. */
const TALKS_WHILE = new Set<number>([ACTIVITY.none, ACTIVITY.idle, ACTIVITY.talk, ACTIVITY.sit, ACTIVITY.sitSteps]);
/** He faces her this long (s), and walks on beside her this far (m) off if she does not stop, this much faster (m/s) a metre he falls behind. Tuned by feel. */
const TALK_S = 3;
const TALK_GAP = 1;
const TALK_CLOSE_RATE = 3;
/** A cat or dog at rest is petted from this far (m) and wide of his facing (cosine, and the one shown's), on the floor he stands on (its feet this far (m) off his at most). Tuned by feel. */
const ANIMAL_REACH = 1.3;
const ANIMAL_ARC = 0.26;
const KEPT_ANIMAL_ARC = 0;
const ANIMAL_FLOOR = 0.3;
/** A bin or news box is lifted from this far (m) and wide of his facing (cosine, and the one shown's), its foot or middle this far (m) over or under the ground he stands on at most. Tuned by feel. */
const PROP_REACH = 1.3;
const PROP_ARC = 0.5;
const KEPT_PROP_ARC = 0.25;
const PROP_FLOOR = 0.8;
/** Kneeling, his hand is this far (m) ahead of him (the `kneel` clip's), where its head should be; standing between these (m) from its head already he does not shuffle. Tuned by feel. */
const PET_AHEAD = 0.45;
const PET_NEAR = 0.35;
const PET_FAR = 0.55;
/** He pets it this long (s), his hand stroking by this (rad of turn) this often (Hz); one time in this many a cat wants none of it. Tuned by feel. */
const PET_S = 2.5;
const STROKE = 0.07;
const STROKE_HZ = 1.2;
const CAT_REFUSES_EVERY = 3;
/** The `kneel` clip takes this long (s) in and out; he gets up this many times as fast, so he is on his feet in 0.5 s. */
const KNEEL_BLEND_S = 0.7;
const STRAIGHTEN_RATE = 1.4;
/** The `buy` clip's length (s), when the cup is in his other hand, and how fast he breaks it off (s). */
const BUY_S = ACTIVITY_SECONDS.buy;
const HANDED_S = 2.85;
const BUY_BLEND_S = 0.35;
/** A cup this faintly held keeps the hand it goes to free of the clip's main limbs (`ActivityPose.cup`). */
const HAND_KEPT = 1e-5;
const SERVED = "Here you go. On the house.";
const PUT_DOWN = { verb: "Put down", text: "Put it down" } as const;
/** What the control does with a cup in his hand and nothing in reach. */
const DROP = { verb: "Drop", text: "Drop the cup" } as const;
const COUNTER_WORDS = {
  open: { verb: "Buy", text: "Buy a coffee" },
  shut: { verb: "Closed", text: "Closed" },
  unattended: { verb: "Wait", text: "Nobody is serving" },
} as const;
/** He stands at the spot within this far (m) and this far (rad) off its heading; past this long (s) something is in his way and he gives up. Tuned by feel. */
const AT_SPOT = 0.12;
const FACED = 0.2;
const APPROACH_S = 2.5;
/** A step longer than this (m) is walked facing the way it goes; a shorter one is a shuffle. */
const SHUFFLE_M = 0.3;
/** His figure turns this fast (rad/s), as his walker does at most. */
const TURN_RATE = 8;
/** The `sitDown` clip lowers him between these times (s); getting up runs it backwards this many times as fast, so he is on his feet in 0.5 s. */
const SIT_FROM = 0.2;
const SIT_TO = 1;
const RISE_RATE = 1.6;
/** A walk control already held when he pressed counts as a wish to walk only after this long (s): he runs up to a bench and presses with it still down. */
const HELD_GRACE_S = 1;

const _torso = new THREE.Vector3();
const _spot = { x: 0, z: 0 };
const _prop = new THREE.Vector3();
const _beside = new THREE.Vector3();

/**
 * What the interact control does on foot in the open world: the nearest thing to act on, and the action under way. While he sits or kneels his walker stays where it is,
 * standing and undrawn, and his figure is drawn in the clip: every hit, shot, arrest and camera reads the same body as ever.
 */
export class OnFootInteract {
  readonly talk = new OnFootTalk();
  readonly coffee = new OnFootCoffee();
  readonly carry: OnFootCarry;
  private readonly host: InteractHost;
  private readonly steer: OnFootSteer;
  private readonly arms: OnFootArms;
  private doing: Doing = "free";
  private kind: TargetKind = "none";
  private index = -1;
  private words: { verb: string; text: string } | null = null;
  private sinceLook = Infinity;
  private bestKind: TargetKind = "none";
  private bestIndex = -1;
  private bestScore = Infinity;
  private seatsOf: readonly Placed[] | null = null;
  private seats: Float64Array = new Float64Array(0);
  /** Where the taken seat's row starts in `seats`. */
  private seat = 0;
  /** The spot he walks to, and the heading he turns to there before his figure takes over. */
  private goalX = 0;
  private goalZ = 0;
  private firstYaw = 0;
  private pets = 0;
  private arrived = false;
  private elapsed = 0;
  private weapon: WeaponId = "fists";
  private heldFor = 0;
  /** How far down onto the seat he is (0 to 1). */
  private sunk = 0;
  private readonly pose: FigurePose = { x: 0, z: 0, yaw: 0, stride: 0, speed: 0, feetY: 0, surfaceY: 0, activity: ACTIVITY.none, clock: 0, left: ACTIVITY_OPEN_ENDED, cup: 0 };

  constructor(host: InteractHost, steer: OnFootSteer, arms: OnFootArms) {
    this.host = host;
    this.carry = new OnFootCarry(host);
    this.steer = steer;
    this.arms = arms;
  }

  /** An action is under way: his walk controls are not his. */
  get busy(): boolean {
    return this.doing !== "free";
  }

  /** His figure as it is drawn in his walker's place, null while the walker itself is drawn. */
  figure(): FigurePose | null {
    return this.doing === "free" || this.doing === "talk" || this.doing === "approach" ? null : this.pose;
  }

  /** Fire goes down: what fills his hands is thrown; a sip while he holds a cup (an empty one is dropped); spent while he sits or gets up off his knee; on his feet it ends what he does and the weapon has it. */
  use(): boolean {
    if (this.carry.index >= 0) {
      if (!this.carry.lowering) this.carry.throwIt();
      return true;
    }
    if (this.coffee.held && (this.doing === "seated" || this.figure() === null)) {
      if (!this.coffee.sip()) this.dropCup();
      return true;
    }
    if (this.doing === "clip") this.leave();
    if (this.figure() !== null) return true;
    this.finish();
    return false;
  }

  /** What he carries is stood on the ground before him, or falls where a wall or something solid leaves it no room. */
  private putDown(): void {
    if (this.carry.lowering) return;
    const { ragdolls } = this.host;
    if (ragdolls.walkerTorso(_torso)) {
      setDownSpot(_torso, ragdolls.walker.facing, _spot);
      const floor = activeGround().heightAt(_spot.x, _spot.z, _torso.y);
      if (floor !== NO_FLOOR && Math.abs(floor - this.feetY()) < PROP_FLOOR && !this.host.people().wallBetween(_torso.x, _torso.y, _torso.z, _spot.x, _torso.y, _spot.z) && this.carry.hasRoom(_torso, Math.max(floor, this.feetY()))) {
        this.carry.setDown(_spot.x, floor, _spot.z);
        return;
      }
    }
    this.carry.drop();
  }

  /** He gets into `car`: what he carries goes down beside him on the nearer side of its door with room, out of the door's swing. With no room on either, `release` lets it fall. */
  setAside(car: DeformableCar): void {
    if (this.carry.index < 0 || this.carry.lowering || !this.host.ragdolls.walkerTorso(_torso)) return;
    const nearer = besideDoor(car, _torso, -1, _beside).distanceToSquared(_torso) <= besideDoor(car, _torso, 1, _beside).distanceToSquared(_torso) ? -1 : 1;
    for (let way = nearer, tries = 0; tries < 2; way = -way, tries++) {
      const { x, z } = besideDoor(car, _torso, way, _beside);
      const floor = activeGround().heightAt(x, z, _torso.y);
      if (floor === NO_FLOOR || Math.abs(floor - this.feetY()) >= PROP_FLOOR || this.host.people().wallBetween(_torso.x, _torso.y, _torso.z, x, _torso.y, z) || !this.carry.fitsAt(x, floor, z)) continue;
      this.carry.setDown(x, floor, z);
      return;
    }
  }

  /** The cup leaves his hand, if one is in it. */
  dropCup(): void {
    if (!this.coffee.held) return;
    this.host.dropCup();
    this.coffee.drop();
  }

  /** How far (m) sitting or kneeling has brought his torso down. */
  eyeDrop(): number {
    if (this.pose.activity === ACTIVITY.kneel) return KNEEL_DROP * smoothstep(Math.max(0, Math.min(1, this.pose.clock / KNEEL_BLEND_S, this.pose.left / KNEEL_BLEND_S)));
    return this.sunk * Math.max(0, HIP_Y + this.pose.feetY - this.pose.surfaceY - CAR_DOOR.hipOverSeat);
  }

  /** The interact control goes down: the action under way ends, else the nearest thing is acted on. */
  press(): void {
    if (this.carry.index >= 0) {
      this.putDown();
      return;
    }
    if (this.doing === "free") this.look();
    else if (this.doing !== "talk") {
      this.leave();
      return;
    }
    if (this.kind === "seat") this.goSit(this.index * SEAT.FLOATS);
    else if (this.kind === "person") this.speak();
    else if (this.kind === "animal") this.goPet();
    else if (this.kind === "counter") this.goBuy();
    else if (this.kind === "prop") this.lift();
    else this.dropCup();
  }

  /** The bin or news box he faces comes up into both his hands. */
  private lift(): void {
    this.arms.putAway();
    this.dropCup();
    this.finish();
    this.sinceLook = Infinity;
    this.carry.take(this.index);
  }

  /** What the control does now, for the prompt and the touch button; `onPad`: the pad's button does it too. */
  act(onPad: boolean): FootHud["act"] {
    if (this.doing === "seated") return { verb: "Stand", text: "Stand up", onPad };
    if (this.carry.index >= 0) return { verb: PUT_DOWN.verb, text: PUT_DOWN.text, onPad };
    const words = this.words ?? (this.coffee.held ? DROP : null);
    return (this.doing === "free" || this.doing === "talk") && words !== null ? { verb: words.verb, text: words.text, onPad } : null;
  }

  /** One frame on foot: looks round while he is free, else carries the action on. True while his walk controls are not his. */
  hold(dt: number): boolean {
    this.talk.frame(dt);
    this.coffee.frame(dt);
    const upright = this.host.ragdolls.walker.state === "stand";
    if (!upright || this.arms.weapon !== "fists") this.dropCup();
    if (this.carry.index >= 0) {
      if (!upright) this.carry.drop();
      else if (this.arms.weapon !== "fists") this.putDown();
      return false;
    }
    if (this.doing === "free") {
      this.sinceLook += dt;
      if (this.sinceLook >= 1 / FIND_HZ) this.look();
      return false;
    }
    if (this.host.ragdolls.walker.state !== "stand") {
      this.finish();
      return false;
    }
    if (this.walkAsked(dt) || this.arms.aiming || this.arms.weapon !== this.weapon || this.seatGone()) this.leave();
    this.carryOn(dt);
    this.pose.cup = this.coffee.held ? this.coffee.grip() : this.pose.activity === ACTIVITY.buy ? HAND_KEPT : 0;
    return this.busy;
  }

  /** The bench he sits on, or is on his way to, has been knocked off its spot. */
  private seatGone(): boolean {
    if (this.kind !== "seat") return false;
    const prop = this.seats[this.seat + SEAT.prop]!;
    return prop >= 0 && this.host.propKnocked(prop);
  }

  /** He is not on foot in the open world any more: whatever he was doing is over, and nobody speaks to him. His cup waits for him to get out of his car, but not in another scene. */
  release(): void {
    this.finish();
    this.talk.hush();
    if (this.carry.index >= 0) {
      this.putDown();
      // His hands take it the rest of the way down while he still stands at the car's door.
      if (!this.host.ragdolls.walker.active) this.carry.land();
    }
    if (this.host.people().city === null) this.coffee.drop();
  }

  /** What he was doing is over this instant, his own body drawn again. */
  private finish(): void {
    if (this.doing === "free") return;
    if (this.figure() !== null) this.host.ragdolls.showWalker(true);
    this.doing = "free";
    this.pose.activity = ACTIVITY.none;
    this.sunk = 0;
    this.sinceLook = Infinity;
  }

  /** The way out of the action: at once before he has reached the seat, else back up and off it. */
  private leave(): void {
    if (this.doing === "approach" || this.doing === "talk") this.finish();
    else if (this.doing === "stepIn") this.doing = "stepOut";
    else if (this.doing === "sitDown" || this.doing === "seated") {
      this.pose.clock = this.doing === "seated" ? SIT_TO : Math.min(this.pose.clock, SIT_TO);
      this.pose.activity = ACTIVITY.sitDown;
      this.doing = "rise";
    } else if (this.doing === "clip") {
      this.doing = "straighten";
      if (this.pose.activity === ACTIVITY.buy) {
        this.pose.left = Math.min(this.pose.left, BUY_BLEND_S);
        return;
      }
      this.pose.left = KNEEL_BLEND_S;
      this.host.people().pet(this.index, 0, this.pose.x, this.pose.z, false);
    }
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
    const { pose, seats, seat } = this;
    const { walker } = this.host.ragdolls;
    if (this.doing === "approach") {
      this.approach(dt);
      return;
    }
    if (this.doing === "talk") {
      this.converse(dt);
      return;
    }
    if (this.doing === "free") return;
    walker.command = 0;
    walker.heading = pose.yaw;
    if (this.doing === "clip" && pose.activity === ACTIVITY.buy) {
      this.buying(dt);
      return;
    }
    if (this.doing === "clip") {
      pose.clock += dt;
      this.turnTo(this.firstYaw + STROKE * detSin(2 * Math.PI * STROKE_HZ * pose.clock), dt);
      if (pose.clock >= PET_S || !this.atRest(this.index)) this.leave();
      return;
    }
    if (this.doing === "straighten") {
      pose.left -= dt * STRAIGHTEN_RATE;
      if (pose.left <= 0) this.finish();
      return;
    }
    const yaw = seats[seat + SEAT.yaw]!;
    if (this.doing === "stepIn") {
      const there = this.stepTo(seats[seat + SEAT.standX]!, seats[seat + SEAT.standZ]!, WALK_SPEED, yaw, dt);
      if (!there || Math.abs(wrapAngle(yaw - pose.yaw)) > FACED) return;
      this.doing = "sitDown";
      pose.activity = ACTIVITY.sitDown;
      pose.clock = 0;
    } else if (this.doing === "sitDown") {
      this.turnTo(yaw, dt);
      pose.clock += dt;
      this.sinkTo(pose.clock);
      if (pose.clock < SIT_TO) return;
      this.doing = "seated";
      pose.activity = ACTIVITY.sit;
      pose.clock = 0;
    } else if (this.doing === "seated") pose.clock += dt;
    else if (this.doing === "rise") {
      pose.clock -= dt * RISE_RATE;
      this.sinkTo(pose.clock);
      if (pose.clock > SIT_FROM) return;
      this.doing = "stepOut";
      pose.activity = ACTIVITY.none;
      pose.clock = 0;
    } else {
      this.host.ragdolls.walkerTorso(_torso);
      if (this.stepTo(_torso.x, _torso.z, RUN_SPEED, pose.yaw, dt)) this.finish();
    }
  }

  /** The clip at the counter: the cup is in his hand when it comes to that, and the clerk says so. */
  private buying(dt: number): void {
    const { pose } = this;
    pose.clock += dt;
    pose.left = BUY_S - pose.clock;
    if (!this.coffee.held && pose.clock >= HANDED_S) {
      this.coffee.take();
      this.clerkSays(SERVED);
    }
    if (pose.left <= 0) this.finish();
  }

  /** Whoever serves turns to him, and says `line` if there is one. */
  private clerkSays(line: string | null): void {
    const people = this.host.people();
    if (people.city === null || this.coffee.clerk < 0 || !this.host.ragdolls.walkerTorso(_torso)) return;
    if (line === null) this.talk.face(people, people.city, this.coffee.clerk, _torso.x, _torso.z);
    else this.talk.tell(people, people.city, this.coffee.clerk, line, _torso.x, _torso.z);
  }

  /** He steps up to the counter for a cup: it costs nothing, there is no money in the game. */
  private goBuy(): void {
    const { coffee } = this;
    if (coffee.service !== "open") return;
    this.arms.putAway();
    this.goTo(coffee.x, coffee.z, coffee.yaw);
  }

  /** She says her line; standing still he turns to her, walking he hears it as he goes. */
  private speak(): void {
    const { weapon } = this.arms;
    if (!this.host.ragdolls.walkerTorso(_torso)) return;
    this.talk.speak(this.host.people(), this.index, _torso.x, _torso.z, weapon !== "fists" && weapon !== "hook", this.coffee.held);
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
    this.goTo(seats[row + SEAT.walkX]!, seats[row + SEAT.walkZ]!, hypot2(dx, dz) > SHUFFLE_M ? detAtan2(dx, dz) : seats[row + SEAT.yaw]!);
  }

  /** He goes to kneel with his hand on the animal's head, from in front of it or beside it. */
  private goPet(): void {
    const { city } = this.host.people();
    if (city === null || !this.host.ragdolls.walkerTorso(_torso)) return;
    const { poses } = city;
    const facing = poses.yaw[this.index]!;
    const { ahead } = sittingHead(ANIMAL_SHAPES[poses.look[this.index]! >>> LOOK.speciesShift]!);
    const headX = poses.x[this.index]! + ahead * detSin(facing);
    const headZ = poses.z[this.index]! + ahead * detCos(facing);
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
    if (this.elapsed > APPROACH_S || (this.kind === "animal" && !this.atRest(this.index))) {
      this.finish();
      return;
    }
    if (!this.arrived) this.arrived = this.steer.walkOver(this.goalX, this.goalZ, AT_SPOT);
    if (!this.arrived) return;
    walker.command = 0;
    walker.heading = this.firstYaw;
    if (Math.abs(wrapAngle(walker.facing - this.firstYaw)) > FACED || !ragdolls.walkerTorso(_torso)) return;
    const { pose } = this;
    pose.x = _torso.x;
    pose.z = _torso.z;
    pose.yaw = walker.facing;
    pose.stride = 0;
    pose.speed = 0;
    pose.feetY = this.feetY();
    pose.clock = 0;
    pose.left = ACTIVITY_OPEN_ENDED;
    ragdolls.showWalker(false);
    if (this.kind === "counter") {
      pose.surfaceY = this.coffee.top;
      pose.activity = ACTIVITY.buy;
      pose.left = BUY_S;
      this.doing = "clip";
      this.clerkSays(null);
      return;
    }
    if (this.kind === "animal") {
      pose.activity = ACTIVITY.kneel;
      this.doing = "clip";
      this.host.people().pet(this.index, PET_S, pose.x, pose.z, this.likes(this.index));
      return;
    }
    pose.surfaceY = this.seats[this.seat + SEAT.top]!;
    pose.activity = ACTIVITY.none;
    this.doing = "stepIn";
  }

  /** Whether animal `civilian` is still at rest, to be petted. */
  private atRest(civilian: number): boolean {
    const { city } = this.host.people();
    return city !== null && city.poses.shown[civilian] === 1 && city.poses.speed[civilian] === 0;
  }

  /** A dog always likes it, a cat two times in three. */
  private likes(civilian: number): boolean {
    this.pets++;
    return this.speciesOf(civilian) === SPECIES.dog || (civilian + this.pets) % CAT_REFUSES_EVERY !== 0;
  }

  private speciesOf(civilian: number): number {
    return (this.host.people().city?.poses.look[civilian] ?? 0) >>> LOOK.speciesShift;
  }

  /** His figure steps toward (x, z), facing the way it goes until the last shuffle turns it to `yaw`; true once it is there. */
  private stepTo(x: number, z: number, speed: number, yaw: number, dt: number): boolean {
    const { pose } = this;
    const dx = x - pose.x;
    const dz = z - pose.z;
    const gap = hypot2(dx, dz);
    const step = speed * dt;
    this.turnTo(gap > SHUFFLE_M ? detAtan2(dx, dz) : yaw, dt);
    if (gap <= step) {
      pose.x = x;
      pose.z = z;
      pose.speed = 0;
      return true;
    }
    pose.x += (dx / gap) * step;
    pose.z += (dz / gap) * step;
    pose.speed = speed;
    pose.stride += step * STRIDE_RADIANS_PER_METRE;
    return false;
  }

  private turnTo(yaw: number, dt: number): void {
    const most = TURN_RATE * dt;
    this.pose.yaw = wrapAngle(this.pose.yaw + Math.max(-most, Math.min(most, wrapAngle(yaw - this.pose.yaw))));
  }

  /** His hips at the place the clip's second `clock` has them: they go back over the seat as they go down, on the clip's own easing, so his feet do not slide. */
  private sinkTo(clock: number): void {
    const { pose, seats, seat } = this;
    this.sunk = smoothstep(Math.max(0, Math.min(1, (clock - SIT_FROM) / (SIT_TO - SIT_FROM))));
    pose.x = seats[seat + SEAT.standX]! + (seats[seat + SEAT.hipX]! - seats[seat + SEAT.standX]!) * this.sunk;
    pose.z = seats[seat + SEAT.standZ]! + (seats[seat + SEAT.hipZ]! - seats[seat + SEAT.standZ]!) * this.sunk;
  }

  /** The thing he can act on that he faces most squarely becomes the target; the one he has is kept until another is clearly better (`offer`). */
  private look(): void {
    const { ragdolls } = this.host;
    this.sinceLook = 0;
    this.bestKind = "none";
    this.bestIndex = -1;
    this.bestScore = Infinity;
    if (ragdolls.walker.state === "stand" && ragdolls.walkerTorso(_torso)) {
      const gap = this.coffee.held ? Infinity : this.coffee.look(this.host.people(), _torso, ragdolls.walker.facing);
      // Its whole length is before him, so the clerk behind it, whom he may face more squarely than its middle, does not take the prompt.
      if (gap < Infinity) this.offer("counter", this.coffee.shop, gap, COUNTER_REACH, 0);
      this.lookAtSeats();
      this.lookAtPeople();
      if (!this.host.guest()) this.lookAtProps();
    }
    this.settle();
  }

  /** The target is the best thing found. */
  private settle(): void {
    // A counter's words change while it stays the target: its clerk comes, its hours end.
    if (this.bestKind === this.kind && this.bestIndex === this.index && this.kind !== "counter") return;
    this.kind = this.bestKind;
    this.index = this.bestIndex;
    this.words = this.wordsOf(this.kind);
  }

  private wordsOf(kind: TargetKind): { verb: string; text: string } | null {
    if (kind === "seat") return { verb: "Sit", text: "Sit" };
    if (kind === "counter") return COUNTER_WORDS[this.coffee.service];
    if (kind === "prop") return { verb: "Pick up", text: this.carry.textOf(this.index) };
    if (kind === "animal") return { verb: "Pet", text: this.speciesOf(this.index) === SPECIES.dog ? "Pet the dog" : "Pet the cat" };
    const { city } = this.host.people();
    return kind === "person" && city !== null ? { verb: "Talk", text: `Talk to ${residentFirstName(city.state, this.index)}` } : null;
  }

  /** Something `gap` m away and `off` rad off his facing, within `reach` m. */
  private offer(kind: TargetKind, index: number, gap: number, reach: number, off: number): void {
    const kept = kind === this.kind && index === this.index;
    const score = off + OFF_PER_M * gap - (kept ? KEEP_RAD : 0);
    if (gap > (kept ? reach + KEEP_M : reach) || score >= this.bestScore) return;
    this.bestKind = kind;
    this.bestIndex = index;
    this.bestScore = score;
  }

  /** How far (rad) off his facing the way (dx, dz) is. */
  private offFacing(dx: number, dz: number): number {
    return Math.abs(wrapAngle(detAtan2(dx, dz) - this.host.ragdolls.walker.facing));
  }

  private lookAtPeople(): void {
    const people = this.host.people();
    const crowd = people.city;
    if (crowd === null) return;
    const { poses } = crowd;
    const facing = this.host.ragdolls.walker.facing;
    const ahead = detCos(facing);
    const aside = detSin(facing);
    const far = PERSON_REACH + KEEP_M;
    for (let civilian = 0; civilian < poses.count; civilian++) {
      if (Math.abs(poses.x[civilian]! - _torso.x) > far + BODY_STRAY || Math.abs(poses.z[civilian]! - _torso.z) > far + BODY_STRAY) continue;
      const animal = poses.look[civilian]! >>> LOOK.speciesShift !== SPECIES.person;
      if (!(animal ? this.atRest(civilian) : this.wouldTalk(crowd, civilian)) || !people.personSpot(civilian, _spot)) continue;
      const dx = _spot.x - _torso.x;
      const dz = _spot.z - _torso.z;
      const gap = hypot2(dx, dz);
      const chest = poses.feetY[civilian]! + CHEST_HEIGHT;
      const kept = (this.kind === "person" || this.kind === "animal") && this.index === civilian;
      const arc = animal ? (kept ? KEPT_ANIMAL_ARC : ANIMAL_ARC) : kept ? KEPT_ARC : PERSON_ARC;
      if (gap > far || Math.abs(chest - _torso.y) > SAME_FLOOR || dx * aside + dz * ahead < arc * gap) continue;
      if (animal && Math.abs(poses.feetY[civilian]! - this.feetY()) > ANIMAL_FLOOR) continue;
      if (people.wallBetween(_torso.x, _torso.y, _torso.z, _spot.x, chest, _spot.z)) continue;
      const off = this.offFacing(dx, dz);
      if (animal) this.offer("animal", civilian, gap, ANIMAL_REACH, off);
      else this.offer("person", civilian, gap, PERSON_REACH, off);
    }
  }

  private lookAtProps(): void {
    const loads = this.carry.liftable();
    const feet = this.feetY();
    for (let at = 0; at < loads.length; at++) {
      const index = loads[at]!;
      if (!this.carry.spot(index, _prop)) continue;
      const dx = _prop.x - _torso.x;
      const dz = _prop.z - _torso.z;
      const gap = hypot2(dx, dz);
      if (gap > PROP_REACH + KEEP_M || Math.abs(_prop.y - feet) > PROP_FLOOR) continue;
      const off = this.offFacing(dx, dz);
      const kept = this.kind === "prop" && this.index === index;
      if (detCos(off) < (kept ? KEPT_PROP_ARC : PROP_ARC) || this.host.people().wallBetween(_torso.x, _torso.y, _torso.z, _prop.x, _torso.y, _prop.z)) continue;
      this.offer("prop", index, gap, PROP_REACH, off);
    }
  }

  /** The height (m) of the ground under his torso (`_torso`). */
  private feetY(): number {
    const ground = activeGround().heightAt(_torso.x, _torso.z, _torso.y);
    return ground === NO_FLOOR ? 0 : ground;
  }

  private wouldTalk(crowd: CivilianCrowd, civilian: number): boolean {
    const { poses, state } = crowd;
    if (!TALKS_WHILE.has(poses.activity[civilian]!)) return false;
    const purpose = state.ints[civilian * RESIDENT_INT_STRIDE + RESIDENT_INT.legPurpose]!;
    return purpose !== PURPOSE.flee && purpose !== PURPOSE.fight;
  }

  private lookAtSeats(): void {
    const placed = this.host.props();
    if (this.seatsOf !== placed) {
      this.seatsOf = placed;
      this.seats = streetSeats(placed);
    }
    const { seats } = this;
    for (let row = 0; row < seats.length; row += SEAT.FLOATS) {
      const dx = _torso.x - seats[row + SEAT.walkX]!;
      const dz = _torso.z - seats[row + SEAT.walkZ]!;
      const gap = hypot2(dx, dz);
      if (gap > SEAT_REACH + KEEP_M || Math.abs(_torso.y - seats[row + SEAT.top]!) > SAME_FLOOR) continue;
      const outX = seats[row + SEAT.walkX]! - seats[row + SEAT.standX]!;
      const outZ = seats[row + SEAT.walkZ]! - seats[row + SEAT.standZ]!;
      if (dx * outX + dz * outZ < -SEAT_BEHIND * hypot2(outX, outZ)) continue;
      const prop = seats[row + SEAT.prop]!;
      if (prop >= 0 && this.host.propKnocked(prop)) continue;
      this.offer("seat", row / SEAT.FLOATS, gap, SEAT_REACH, this.offFacing(seats[row + SEAT.hipX]! - _torso.x, seats[row + SEAT.hipZ]! - _torso.z));
    }
  }
}
