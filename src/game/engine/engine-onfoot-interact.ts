import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { CAR_DOOR } from "../ai/civilians/civilian-car-door.ts";
import { PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { CHEST_HEIGHT, LOOK, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import type { FootHud } from "../hud/hud-store.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { HIP_Y } from "../present/civilian-anim-rig.ts";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import { RUN_SPEED, WALK_SPEED } from "../present/walker-locomotion.ts";
import { smoothstep, wrapAngle } from "../present/walker-math.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { SEAT, streetSeats } from "../world/openworld/street-seats.ts";
import type { Placed } from "../world/placements.ts";
import type { OnFootArms, WeaponId } from "./engine-onfoot-arms.ts";
import type { OnFootSteer } from "./engine-onfoot-steer.ts";
import { OnFootTalk, type PeopleHere } from "./engine-onfoot-talk.ts";
import type { FigurePose } from "./openworld-players.ts";

/** What interacting needs of the on-foot director and the engine. */
type InteractHost = {
  ragdolls: RagdollSystem;
  /** The course's placed props, and whether one is off its spot. */
  props(): readonly Placed[];
  propKnocked(index: number): boolean;
  people(): PeopleHere;
};

type TargetKind = "none" | "seat" | "person";
/** `talk` and `approach` are his own body's; from `stepIn` to `stepOut` his figure is drawn in its place. */
type Doing = "free" | "talk" | "approach" | "stepIn" | "sitDown" | "seated" | "rise" | "stepOut";

/** How often (Hz) he looks for something to act on: quick enough to read as at once, tuned by feel. */
const FIND_HZ = 5;
/** Another target must be this much (m) nearer than the one shown to take the prompt, and the one shown keeps it this far past its reach. Tuned by feel. */
const KEEP_M = 0.35;
/** A seat is offered this far (m) from the spot in front of it, and to somebody no farther than this (m) behind that spot. Tuned by feel. */
const SEAT_REACH = 1.4;
const SEAT_BEHIND = 0.3;
/** A seat whose top is this far (m) from his chest's height is on another floor. */
const SAME_FLOOR = 1.2;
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
/** He stands at the seat within this far (m) and this far (rad) off its heading; past this long (s) something is in his way and he gives up. Tuned by feel. */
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

/**
 * What the interact control does on foot in the open world: the nearest thing to act on, and the action under way. While he sits his walker stays where it is,
 * standing and undrawn, and his figure is drawn in the clip: every hit, shot, arrest and camera reads the same body as ever.
 */
export class OnFootInteract {
  readonly talk = new OnFootTalk();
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
  /** Where the taken seat's row starts in `seats`, and the heading he turns to before his figure takes over. */
  private seat = 0;
  private firstYaw = 0;
  private arrived = false;
  private elapsed = 0;
  private weapon: WeaponId = "fists";
  private heldFor = 0;
  /** How far down onto the seat he is (0 to 1). */
  private sunk = 0;
  private readonly pose: FigurePose = { x: 0, z: 0, yaw: 0, stride: 0, speed: 0, feetY: 0, surfaceY: 0, activity: ACTIVITY.none, clock: 0 };

  constructor(host: InteractHost, steer: OnFootSteer, arms: OnFootArms) {
    this.host = host;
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

  /** Fire goes down: spent while he sits; on his feet it ends what he does and the weapon has it. */
  use(): boolean {
    if (this.figure() !== null) return true;
    this.finish();
    return false;
  }

  /** How far (m) sitting has brought his torso down. */
  eyeDrop(): number {
    return this.sunk * Math.max(0, HIP_Y + this.pose.feetY - this.pose.surfaceY - CAR_DOOR.hipOverSeat);
  }

  /** The interact control goes down: the action under way ends, else the nearest thing is acted on. */
  press(): void {
    if (this.doing === "free") this.look();
    else if (this.doing !== "talk") {
      this.leave();
      return;
    }
    if (this.kind === "seat") this.goSit(this.index * SEAT.FLOATS);
    else if (this.kind === "person") this.speak();
  }

  /** What the control does now, for the prompt and the touch button; `onPad`: the pad's button does it too. */
  act(onPad: boolean): FootHud["act"] {
    if (this.doing === "seated") return { verb: "Stand", text: "Stand up", onPad };
    return (this.doing === "free" || this.doing === "talk") && this.words !== null ? { verb: this.words.verb, text: this.words.text, onPad } : null;
  }

  /** One frame on foot: looks round while he is free, else carries the action on. True while his walk controls are not his. */
  hold(dt: number): boolean {
    this.talk.frame(dt);
    if (this.doing === "free") {
      this.sinceLook += dt;
      if (this.sinceLook >= 1 / FIND_HZ) this.look();
      return false;
    }
    if (this.host.ragdolls.walker.state !== "stand") {
      this.finish();
      return false;
    }
    if (this.walkAsked(dt) || this.arms.aiming || this.arms.weapon !== this.weapon) this.leave();
    this.carryOn(dt);
    return this.busy;
  }

  /** He is not on foot in the open world any more: whatever he was doing is over, and nobody speaks to him. */
  release(): void {
    this.finish();
    this.talk.hush();
  }

  /** What he was doing is over this instant, his own body drawn again. */
  private finish(): void {
    if (this.doing === "free") return;
    if (this.figure() !== null) this.host.ragdolls.showWalker(true);
    this.doing = "free";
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

  /** She says her line; standing still he turns to her, walking he hears it as he goes. */
  private speak(): void {
    const { weapon } = this.arms;
    if (!this.host.ragdolls.walkerTorso(_torso)) return;
    this.talk.speak(this.host.people(), this.index, _torso.x, _torso.z, weapon !== "fists" && weapon !== "hook");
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
    this.firstYaw = hypot2(dx, dz) > SHUFFLE_M ? detAtan2(dx, dz) : seats[row + SEAT.yaw]!;
    this.doing = "approach";
    this.arrived = false;
    this.begin();
  }

  /** His own body walks to the spot in front of the seat and turns; then his figure takes over where it stands. */
  private approach(dt: number): void {
    const { ragdolls } = this.host;
    const { walker } = ragdolls;
    this.elapsed += dt;
    if (this.elapsed > APPROACH_S) {
      this.finish();
      return;
    }
    if (!this.arrived) this.arrived = this.steer.walkOver(this.seats[this.seat + SEAT.walkX]!, this.seats[this.seat + SEAT.walkZ]!, AT_SPOT);
    if (!this.arrived) return;
    walker.command = 0;
    walker.heading = this.firstYaw;
    if (Math.abs(wrapAngle(walker.facing - this.firstYaw)) > FACED || !ragdolls.walkerTorso(_torso)) return;
    const { pose } = this;
    const ground = activeGround().heightAt(_torso.x, _torso.z, _torso.y);
    pose.x = _torso.x;
    pose.z = _torso.z;
    pose.yaw = walker.facing;
    pose.stride = 0;
    pose.speed = 0;
    pose.feetY = ground === NO_FLOOR ? 0 : ground;
    pose.surfaceY = this.seats[this.seat + SEAT.top]!;
    pose.activity = ACTIVITY.none;
    pose.clock = 0;
    this.doing = "stepIn";
    ragdolls.showWalker(false);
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

  /** The nearest thing he can act on becomes the target; the one he has is kept until another is `KEEP_M` nearer. */
  private look(): void {
    const { ragdolls } = this.host;
    this.sinceLook = 0;
    this.bestKind = "none";
    this.bestIndex = -1;
    this.bestScore = Infinity;
    if (ragdolls.walker.state === "stand" && ragdolls.walkerTorso(_torso)) {
      this.lookAtSeats();
      this.lookAtPeople();
    }
    if (this.bestKind === this.kind && this.bestIndex === this.index) return;
    this.kind = this.bestKind;
    this.index = this.bestIndex;
    this.words = this.wordsOf(this.kind);
  }

  private wordsOf(kind: TargetKind): { verb: string; text: string } | null {
    if (kind === "seat") return { verb: "Sit", text: "Sit" };
    const { city } = this.host.people();
    return kind === "person" && city !== null ? { verb: "Talk", text: `Talk to ${residentFirstName(city.state, this.index)}` } : null;
  }

  private offer(kind: TargetKind, index: number, gap: number, reach: number): void {
    const kept = kind === this.kind && index === this.index ? KEEP_M : 0;
    if (gap > reach + kept || gap - kept >= this.bestScore) return;
    this.bestKind = kind;
    this.bestIndex = index;
    this.bestScore = gap - kept;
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
      if (!this.wouldTalk(crowd, civilian) || !people.personSpot(civilian, _spot)) continue;
      const dx = _spot.x - _torso.x;
      const dz = _spot.z - _torso.z;
      const gap = hypot2(dx, dz);
      const chest = poses.feetY[civilian]! + CHEST_HEIGHT;
      const arc = this.kind === "person" && this.index === civilian ? KEPT_ARC : PERSON_ARC;
      if (gap > far || Math.abs(chest - _torso.y) > SAME_FLOOR || dx * aside + dz * ahead < arc * gap) continue;
      if (people.wallBetween(_torso.x, _torso.y, _torso.z, _spot.x, chest, _spot.z)) continue;
      this.offer("person", civilian, gap, PERSON_REACH);
    }
  }

  private wouldTalk(crowd: CivilianCrowd, civilian: number): boolean {
    const { poses, state } = crowd;
    if (poses.look[civilian]! >>> LOOK.speciesShift !== SPECIES.person || !TALKS_WHILE.has(poses.activity[civilian]!)) return false;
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
      this.offer("seat", row / SEAT.FLOATS, gap, SEAT_REACH);
    }
  }
}
