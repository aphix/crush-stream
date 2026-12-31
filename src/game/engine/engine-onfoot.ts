import * as THREE from "three";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import type { DeformableCar } from "../vehicle/car.ts";
import type { DriverSeat } from "../vehicle/car-drive.ts";
import type { Ejection } from "../vehicle/ejection.ts";
import { blankStrike, fell, footing, runsDown } from "../scenes/figure-strike.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { FOOT_TOUCH, PAD_BUTTON, type PadState, type TouchPad } from "../vehicle/gamepad.ts";
import type { ChaseCamera } from "../present/engine-camera.ts";
import type { DriverLook } from "../present/driver-look.ts";
import { OnFootFlow, type OnFootRefusal, type OnFootSense, type OnFootStep } from "../present/onfoot-flow.ts";
import type { FootHud } from "../hud/hud-store.ts";
import type { OnFootView } from "../present/walker-camera.ts";
import { OnFootCamera } from "./onfoot-camera.ts";
import type { Sight } from "../present/spectate-cam.ts";
import { doorBlocked, doorInReach, doorSpot, inPlay } from "./onfoot-doors.ts";
import { entrySeat, SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { OnFootRide, type OnFootDesk } from "./engine-onfoot-ride.ts";
import { StreetShouts } from "./engine-onfoot-shout.ts";
import { ENTRY } from "./engine-openworld-seats.ts";
import { SEAT_KEYS, TETHER_KEYS } from "./engine-keys.ts";
import { OnFootSteer } from "./engine-onfoot-steer.ts";
import type { FootDoes } from "../ai/openworld-crime/offence-source.ts";
import { gunAt, OnFootArms, type Gun } from "./engine-onfoot-arms.ts";
import { OnFootHands } from "./engine-onfoot-hands.ts";
import { OnFootCell } from "./engine-onfoot-cell.ts";
import type { HeldIn } from "./engine-openworld-cells.ts";
import { type InteractHost, OnFootInteract } from "./engine-onfoot-interact.ts";
import { HELD, isSwung } from "../world/openworld/held-items.ts";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { followAnchor } from "./body-follow.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { BODY_POSTURE, GRASP, type BodyMotion } from "../net/body-codec.ts";
import type { BodyHost } from "./openworld-bodies.ts";
import { dragOwnWalker, knockOwnWalker, STRIKE_COOLDOWN } from "./onfoot-shared.ts";

/** What the director needs from the engine: the objects it acts on, and the questions only the engine can answer. */
interface OnFootHost extends InteractHost {
  seat: DriverSeat;
  view: ChaseCamera;
  camera: THREE.PerspectiveCamera;
  keys: ReadonlySet<string>;
  pad: PadState;
  touch: TouchPad;
  cars(): readonly DeformableCar[];
  /** The game is running a scene with a player's car to leave: free play, a race (not in its menu), a derby, a mini game, a rig; online or off. */
  available(): boolean;
  /** A race is on: Escape and the pad's Back are its pause menu's, so they are not swallowed on foot. */
  racing(): boolean;
  /** What the city's driver of car `car` says to him as he sits down beside him, null for nothing. */
  companyLine(car: number): FootHud["said"];
  /** Whether he sits, arrested, in a police car that has crashed and stands: he can climb out. */
  canBreakOut(): boolean;
  /** What he was arrested for, in words; empty when nobody has said. */
  arrestedFor(): string;
  /** He does (a guest asks the host). */
  breakOut(): void;
  /** The screen goes black, and stays so while he sees nothing (`isBlind`). */
  blackOut(): void;
  /** Whether the room at (x, z), if any, is there to be seen. */
  isRoomBuilt(x: number, z: number): boolean;
  /** The player's own look, as the garage dresses him. */
  look(): DriverLook;
  /** The scene's solids the camera keeps its line of sight clear of, or null where there are none. */
  sight(): Sight | null;
  /** The open world's free roam (solo, or a room's lobby): the reset puts him in a fresh car near where he is, and his thrown-out driver is his to walk. */
  openWorld(): boolean;
  /** This browser runs the cars (solo, a netplay host): it moves his car and puts its driver back in; a client's are the host's. */
  runsCars(): boolean;
  /** Car `index` fresh on the road nearest (x, z), facing the way nearer `facing` (`RaceField.placeNear`); false where there is no clear spot. */
  freshCarNear(index: number, x: number, z: number, facing: number): boolean;
  /** His car back at its spawn, repaired; a client asks the host. */
  respawn(): void;
  /** He sits in car `index` now, the one he drives from here: this browser's own car (`RaceDirector.adoptCar`) and the seat's. */
  adopt(index: number): void;
  /** The car this browser's player drives or last drove (`CrashEngine.drivenCar`): not one he only rode in. */
  drivenCar(): number;
  /** The seats of the open world, null in every other scene: who sits where, and asking for a seat or to leave one. */
  desk(): OnFootDesk | null;
  /** Player (this browser's actor) `actor` sat down in seat `seat`, beside his door: the figure drawn in the car slides from it to his own. */
  sitDown(seat: number): void;
  /** Mouse look (pointer lock) is on. */
  mouseCaptured(): boolean;
  /** Turns mouse look on (inside a user gesture) or off. */
  captureMouse(on: boolean): void;
  /** Where his blow goes who faces the level unit (dirX, dirZ), into `out` (`OpenWorldDirector.strikeWay`): `look` is the ray he aims along. */
  strikeWay(dirX: number, dirZ: number, look: LookRay | null, out: { dirX: number; dirZ: number; rise: number }): void;
  /** His blow lands along the level unit (dirX, dirZ), going up `rise` m a level metre: the host carries it out, a guest tells the host. Whether it landed on something hard. */
  punchLanded(dirX: number, dirZ: number, rise: number): boolean;
  /** One shot of `gun` along `aim`, the unscattered sight line: the host resolves it, a guest tells the host. How far (m) the tracer runs. */
  shootRay(aim: LookRay, gun: Gun): number;
  /** A shot of `gun` was fired along `ray` and its farthest ray went `far` m: the flash, the tracer, the sound, the law. */
  shotFired(ray: LookRay, far: number, gun: Gun): void;
  /** Fire with the hook in hand. */
  hook(): void;
  /** The ragdoll pool as the open world's bodies see it: the host's cable moves his lying walker through it. */
  bodyHost: BodyHost;
}

/** The control that gets him out and in: F or Enter on the keyboard (F only in the open world; `SEAT_KEYS.onFoot`), Y (Triangle) on the pad. Neither drives, steers or switches a scene. */
const ON_FOOT_BUTTON = 1 << PAD_BUTTON.north;
/** Keys the car's seat uses that mean nothing on foot (and would pause, reset or switch cars under his feet). */
const SWALLOWED_KEYS: readonly string[] = [SEAT_KEYS.jump, SEAT_KEYS.reset, SEAT_KEYS.stepOut, SEAT_KEYS.previousCar, SEAT_KEYS.nextCar];
/** The pad's View button (Back, Share, Create: GTA's) is the camera out of the seat, in a race too: there Start pauses. */
const VIEW_BUTTON = 1 << PAD_BUTTON.back;
/** The pad's reset (D-pad down, the touch Respawn): in the open world it puts him back in a fresh car (`resetsToCar`). */
const RESET_BUTTON = 1 << PAD_BUTTON.down;
/** The pad's use, sit, talk: X (Square). */
const INTERACT_BUTTON = 1 << PAD_BUTTON.west;
/** The pad's jump: RB (R1). */
const JUMP_BUTTON = 1 << PAD_BUTTON.rb;
/** The pad's let go: B (Circle). */
const LET_GO_BUTTON = 1 << PAD_BUTTON.east;
/** The pad's dance: R3, which a finger's jump raises too. */
const DANCE_BUTTON = 1 << PAD_BUTTON.r3;
const SWALLOWED_BUTTONS = VIEW_BUTTON | LET_GO_BUTTON | (1 << PAD_BUTTON.lb) | (1 << PAD_BUTTON.rb) | RESET_BUTTON;
const TOUCH_ACT_BUTTON = 1 << FOOT_TOUCH.act;
const TOUCH_VIEW_BUTTON = 1 << FOOT_TOUCH.view;
const TOUCH_WEAPON_BUTTON = 1 << FOOT_TOUCH.weapon;
const TOUCH_LET_GO_BUTTON = 1 << FOOT_TOUCH.letGo;
const TOUCH_JUMP_BUTTON = 1 << FOOT_TOUCH.jump;
export const LET_GO_BUTTONS = LET_GO_BUTTON | TOUCH_LET_GO_BUTTON;

/** Seconds a refusal stays on the prompt. */
const REFUSAL_SECONDS = 2;
/** The open world's refusal for a car with no seat he may take, any door of it. */
const OW_NO_CAR_TEXT = "Walk up to a car's door";

const REFUSAL_TEXT: Record<OnFootRefusal, string> = {
  tooFast: "Stop the car first",
  doorBlocked: "No room to open the door",
  noCarInReach: "Walk up to your car's driver door",
  busy: "",
  locked: "The driver has locked the doors",
  holdsOn: "",
  stopping: "The driver is stopping to let you out",
};
/** What the control does at a door, by what getting in there means (`ENTRY`): the prompt's words and the touch button's. */
const ENTRY_TEXT: Readonly<Record<number, { text: string; verb: string }>> = {
  [ENTRY.free]: { text: "get in", verb: "In" },
  [ENTRY.pull]: { text: "pull the driver out", verb: "Pull" },
  [ENTRY.ride]: { text: "ride along", verb: "Ride" },
};
const HOLD_ON_TEXT = "hold on: keep pressing";
const HELD_TEXT = "A cop has you: pull away, jump or punch to get loose";
const ARRESTED_TEXT = "Under arrest";
/** The steps the bar of a fight for a wheel is told in: the HUD hears of whole ones only. */
const GRIP_SHOWN = 16;

/** Struck down by his cop he leaves the blow at this pace (m/s), and lies limp so long (s) before the screen goes black. */
const BLOW_SPEED = 2.5;
const LIMP_SECONDS = 1;
/** Set down by the law he sees nothing till his view stands by him in a room that is built, or for so long (s) at most. */
const ARRIVE_SECONDS = 3;

const _torso = new THREE.Vector3();
const _haul: BodyMotion = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, posture: BODY_POSTURE.down };
const _spot = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _aimRay = new LookRay();
const _way = { dirX: 0, dirZ: 1, rise: 0 };

/**
 * The player's trip out of his car and back, in any scene that has one: `OnFootFlow` decides what the control does, this carries it out (the walker
 * the ragdoll pool stands up, the seat stepped back, the camera that orbits him) and turns the driving controls into the walker's heading and pace.
 * Presentation only; the one thing it writes to a car is its driver's door, in the open world (`openDoor`): the engine reads `away` to treat the car as a driverless one holding its brakes.
 */
export class OnFootDirector {
  readonly flow = new OnFootFlow();
  readonly arms = new OnFootArms({ armed: () => this.armed(), punch: () => this.punch(), land: () => this.landPunch(), captured: () => this.host.mouseCaptured(), capture: (on) => this.host.captureMouse(on), held: () => this.hands.held, isAtBall: () => this.hands.golf.hasFire, wield: (id) => this.hands.wield(id), sheathe: () => this.hands.sheathe(), use: (throws) => this.interact.use(throws), released: () => this.hands.golf.release(), shoot: (gun) => this.shoot(gun), hook: () => this.host.hook(), changed: () => this.host.changed() });
  private readonly host: OnFootHost;
  private readonly sense: OnFootSense = { car: -1, speed: 0, doorBlocked: false };
  private readonly speed = new Float64Array(1);
  private readonly strike = blankStrike();
  private readonly cam: OnFootCamera;
  private refusal: OnFootRefusal | null = null;
  private readonly shouts = new StreetShouts();
  private refusalLeft = 0;
  /** Whether his car's door is in reach this frame, for the prompt. */
  private reach = false;
  /** That door is what the interact control is for now (`isDoorFirst`). */
  private doorFirst = false;
  /** Steers the walker: the controls, the law's lead and a turn for a shot. */
  readonly steer: OnFootSteer;
  /** What is in his hands (`OnFootHands`), and what the interact control does (`OnFootInteract`). */
  readonly hands: OnFootHands;
  readonly interact: OnFootInteract;
  /** His hold in a cell of the police station, at the end of an arrest. */
  readonly cell = new OnFootCell();
  /** A cop has laid hands on him: he can only strain, leap or strike out. */
  private isHeld = false;
  /** Seconds since his cop struck him down (`knockedOut`), Infinity while none has. */
  private outFor = Infinity;
  /** Seconds since the law set him down, until his view has stood by him there once (`aim`), Infinity then. */
  private arrivingFor = Infinity;
  /** The seats side of his trip: the door, a passenger's seat, what he waits for the host to answer (`OnFootRide`). */
  private readonly ride: OnFootRide;

  constructor(host: OnFootHost) {
    this.host = host;
    this.cam = new OnFootCamera(host);
    this.steer = new OnFootSteer(host, this.arms);
    this.hands = new OnFootHands(host, () => this.interact.figure());
    this.interact = new OnFootInteract(host, this.steer, this.arms, this.hands);
    this.ride = new OnFootRide({ seat: host.seat, desk: () => host.desk(), adopt: (index) => host.adopt(index) });
  }

  /** How far (0 to 1) the reset control's hold is that takes him back to his car, 0 with none (`stepReset`). */
  resetHold = 0;

  /** The view on foot (`OnFootCamera.view`): a drag, a click and every other camera's leavings never change it. */
  get footView(): OnFootView {
    return this.cam.view;
  }

  /** In the open world the reset control (R, D-pad down, Respawn; a tap or a hold, on foot only a hold) puts him in a fresh car near where he is (`resetIntoCar`), on foot or at the wheel; not in a passenger's seat, nor at a guest's wheel (his host does it for him). */
  get resetsToCar(): boolean {
    if (!this.host.openWorld()) return false;
    if (this.flow.phase === "onFoot") return true;
    return this.flow.phase === "inCar" && !this.host.guest() && (this.host.desk()?.mySeat() ?? SEAT_DRIVER) <= SEAT_DRIVER;
  }

  /** On foot in the open world on any machine, guest or not: where the hook's offer starts. */
  get afootInOpenWorld(): boolean {
    return this.host.openWorld() && this.flow.phase === "onFoot";
  }

  /** Whether fire, aim and weapons are his: on foot in the open world, as a guest too. */
  armed(): boolean {
    return this.host.openWorld() && this.flow.phase === "onFoot";
  }

  /** A car or shot of the host struck him (`MSG.bodies`, `struck`): he is knocked limp, launched at (vx, vy, vz) m/s; false while that cannot be (not on foot, struck just now). */
  knocked(vx: number, vy: number, vz: number): boolean {
    return knockOwnWalker(this.host.ragdolls, this.flow, this.strike, vx, vy, vz);
  }

  /** What the law asks after of him (`FootDoes`), into `out`. */
  does(out: FootDoes): void {
    const { walker } = this.host.ragdolls;
    out.lies = !walker.up;
    out.leaps = walker.state === "leap";
    out.strains = this.isHeld && this.interact.at === GRASP.pulls;
    out.armed = gunAt(this.hands.held) !== null;
  }

  /** The host's cable holds his body at `t` (`MSG.bodies`, `roped`): he is knocked if he stands and follows `t` while he lies. */
  dragged(t: BodyMotion): void {
    dragOwnWalker(this.host.bodyHost, this.flow, t, this.strike, this.host.ragdolls);
  }

  private punch(): boolean {
    this.wayOfBlow();
    if (!this.host.ragdolls.walker.punch(false, _way.rise)) return false;
    if (isSwung(this.hands.held)) this.host.swings();
    return true;
  }

  private landPunch(): void {
    const { ragdolls } = this.host;
    const walker = ragdolls.walker;
    if (walker.state !== "stand" || !ragdolls.walkerTorso(_torso)) return;
    this.wayOfBlow();
    if (this.host.punchLanded(_way.dirX, _way.dirZ, _way.rise)) walker.stopSwing();
  }

  /** Where his blow goes now, into `_way`: at what he aims at, else at what is before him. */
  private wayOfBlow(): void {
    const { facing } = this.host.ragdolls.walker;
    const aims = this.aimsAtCentre();
    if (aims) this.host.aimRay(true, _aimRay);
    this.host.strikeWay(detSin(facing), detCos(facing), aims ? _aimRay : null, _way);
  }

  /** Whether his shots are aimed through the view's centre (the mouse is captured, aim is held or he looks through his own eyes) rather than the cursor. */
  aimsAtCentre(): boolean {
    return this.arms.aiming || this.host.mouseCaptured() || this.footView === "first";
  }

  /** One shot of `gun` along the aim: the view's centre when `aimsAtCentre`, else the cursor's ray. */
  private shoot(gun: Gun): void {
    this.host.aimRay(this.aimsAtCentre(), _aimRay);
    this.host.shotFired(_aimRay, this.host.shootRay(_aimRay, gun), gun);
  }

  /**
   * The reset in the open world: a trip on foot ends, and he is at the wheel of his car, fresh (repaired, at rest) on the road nearest where he stood or drove,
   * facing the way he faced. Where no road spot is clear, or on a netplay client (the host runs its cars), it goes back to its spawn.
   * `pickedOwn`: he has just picked his own car anew, so that one is brought to him whatever car he drove.
   */
  resetIntoCar(pickedOwn = false): void {
    const { ragdolls } = this.host;
    const desk = this.host.desk();
    const left = desk?.myCar() ?? -1;
    const driven = (pickedOwn ? desk?.takeOwn() : desk?.respawnMine(true)) ?? -1;
    // A guest is seated by his host, so he reads off its table which car that will be.
    const car = this.host.runsCars() ? driven : (desk?.wheelFor(this.host.drivenCar()) ?? -1);
    if (car < 0) {
      // Others drive every car that is his: the host gives a guest one nobody uses, and only the host knows which.
      if (!this.host.runsCars() && left < 0) {
        this.ride.awaitWheel();
        this.host.respawn();
      }
      return;
    }
    this.host.adopt(car);
    const body = this.host.cars()[left >= 0 ? left : car]!;
    const walking = ragdolls.walkerTorso(_torso);
    const from = walking ? _torso : body.group.position;
    const placed = this.host.runsCars() && this.host.freshCarNear(car, from.x, from.z, walking ? ragdolls.walker.facing : body.yaw);
    this.sitAtWheel(car);
    if (!placed) this.host.respawn();
  }

  /** A guest's R at the wheel is on its way to the host, which seats him. */
  resetSent(): void {
    this.ride.dropOut();
  }

  /** The trip on foot is over: he is at the wheel of car `car`, with no walker on the street. */
  private sitAtWheel(car: number): void {
    const { ragdolls, seat } = this.host;
    ragdolls.stopWalker();
    this.reset();
    this.ride.atWheel();
    seat.focus(car);
    seat.mode = "drive";
  }

  /**
   * Car `car`'s driver is thrown out (`e`): in the open world, when it is the car he drives, the player takes him over (`RagdollSystem.ejectWalker`): he
   * flies limp, gets up once asked and walks, the camera on him, and the car stays where it ends up for him to climb back into. True when he was taken over.
   */
  takeEjected(e: Ejection): boolean {
    const { ragdolls, seat } = this.host;
    if (this.flow.active || !this.host.openWorld() || !this.host.available() || seat.mode !== "drive" || seat.carIndex !== e.car) return false;
    if (ragdolls.ejectWalker(e, this.host.cars()) < 0) return false;
    this.flow.thrownOut(e.car);
    this.ride.dropOut();
    seat.esc();
    this.cam.unframe();
    this.refusal = null;
    return true;
  }

  /** Another player gives him a hand as he lies; nobody gets up out of a cop's hands. */
  helpedUp(): void {
    if (!this.isHeld) this.host.ragdolls.walker.helpUp();
  }

  /** A cop has laid hands on him, or he is loose again: what he was busy with is over. */
  held(on: boolean): void {
    if (on && this.flow.phase !== "onFoot") return;
    this.isHeld = on;
    this.steer.isHeld = on;
    if (!on) this.interact.letGo();
    else if (this.hands.full) this.hands.drop();
  }

  /** The law has him (open world, host and solo): his walker is led where it takes him and nothing he presses acts until it sets him down (`deliver`). */
  arrest(): void {
    this.held(false);
    const wasOnFoot = this.flow.active;
    if (!wasOnFoot && !this.outOfTheCar()) return;
    this.cell.end();
    if (this.hands.full) this.hands.drop();
    // A guest still waiting for a seat gives it up once the host's answer is in (`settle`); one pulled out of his car once he stands on the street (`lead`).
    if (wasOnFoot && !this.ride.waiting) this.giveUpSeat();
    this.flow.arrest();
    this.ride.gotOut();
    this.refusal = null;
    if (this.host.ragdolls.walkerTorso(_torso)) this.lead(_torso.x, _torso.z);
  }

  /** The police pull him out of the car he drives or rides in: it stays where it stands, and he is on the street where his cop first leads him (`lead`). False when he sits in none. */
  private outOfTheCar(): boolean {
    const { seat } = this.host;
    const rides = this.ride.seatedAsPassenger();
    if (!this.host.openWorld() || !this.host.available() || (seat.mode !== "drive" && !rides)) return false;
    this.ride.passenger = rides;
    this.flow.thrownOut(seat.carIndex);
    this.ride.dropOut();
    seat.esc();
    this.cam.unframe();
    return true;
  }

  /** A climb in has seated him while he is still on the street, and the law has him: the seat is free again. */
  private giveUpSeat(): void {
    const desk = this.host.desk();
    if (desk !== null && desk.myCar() >= 0) desk.askOut();
  }

  /** A frame in custody on foot: he walks where his cop leads him; one brought down who will not stop struggling is dragged there by the arms. */
  private led(): void {
    const { ragdolls, bodyHost } = this.host;
    if (ragdolls.walker.up || !this.host.available() || !this.steer.pullsHard() || !ragdolls.dollMotion(WALKER_SLOT, _haul)) this.steer.walkLed();
    else if (this.steer.haul(_haul)) followAnchor(bodyHost, WALKER_SLOT, _haul, 0);
  }

  /** Arrested on a roof: he climbs down way `way` of the city, whatever he presses. */
  climbsDown(way: number): void {
    if (this.flow.phase === "arrested" && this.host.ragdolls.walker.active) this.interact.climbDown(way);
  }

  /** He goes down the stairs of the house he has climbed into: the next lead finds him at its door (`lead`). */
  goesIn(): void {
    if (this.flow.phase !== "arrested") return;
    this.interact.letGo();
    this.host.ragdolls.stopWalker();
  }

  /** His arrest cannot be finished as it goes: his cop strikes him down, and he lies limp till the screen is black (`goUnder`) and the law has set him down (`deliver`). */
  knockedOut(): void {
    if (this.flow.phase !== "arrested" || this.isOut) return;
    this.outFor = 0;
    this.interact.release();
    const { ragdolls } = this.host;
    if (!ragdolls.walkerTorso(_torso)) return;
    const { facing } = ragdolls.walker;
    ragdolls.strikeWalker(WALKER_SLOT, _torso, _forward.set(detSin(facing), 0, detCos(facing)), BLOW_SPEED);
  }

  /** Struck down by his cop, and not come to yet. */
  get isOut(): boolean {
    return this.outFor !== Infinity;
  }

  /** He sees nothing: struck down, or set down where his view has not stood yet. */
  get isBlind(): boolean {
    return this.isOut || this.arrivingFor < ARRIVE_SECONDS;
  }

  private goUnder(dt: number): void {
    const was = this.outFor;
    this.outFor += dt;
    if (was < LIMP_SECONDS && this.outFor >= LIMP_SECONDS) this.host.blackOut();
  }

  /** Nobody has him any more: he is free where his body is. */
  letGo(): void {
    if (this.flow.phase !== "arrested") return;
    this.outFor = Infinity;
    if (!this.ride.waiting) this.giveUpSeat();
    this.flow.released();
  }

  /** His cop leads him to (x, z): his walker walks there until a patrol car takes him; let out again of one that found no way, he stands there first. */
  lead(x: number, z: number): void {
    if (this.flow.phase === "arrested" && !this.host.ragdolls.walker.active) {
      this.standOut(x, z, 0, this.flow.car);
      // Pulled out of his car he had no body yet as the law took him, and nobody gets up from a rolling or a boxed-in seat by himself (`getOut`): on the street he does.
      if (!this.ride.waiting) this.giveUpSeat();
    }
    this.steer.lead(x, z);
  }

  /** He stands on foot at (x, z) facing `yaw`, the seat on `car`; false when no walker can be started. */
  private standOut(x: number, z: number, yaw: number, car: number, floor?: number): boolean {
    const { ragdolls, seat } = this.host;
    this.endView();
    ragdolls.stopWalker();
    const ground = floor ?? activeGround().heightAt(x, z);
    _spot.set(x, ground === NO_FLOOR ? 0 : ground, z);
    seat.focus(car);
    return ragdolls.startWalker(_spot, yaw, { cop: false, look: this.host.look() }) >= 0;
  }

  /** Patrol car `carIndex` has him aboard: his walker is gone from the street and the camera follows the car. */
  take(carIndex: number): void {
    if (this.flow.phase !== "arrested") return;
    this.endView();
    this.host.ragdolls.stopWalker();
    this.host.seat.focus(carIndex);
  }

  /** The law sets him down at (x, z) facing `yaw`, his own car brought to the road nearest (it stays where it is while another player drives it): he stands there and the controls are his again; or he is in the cell `held`, and they are once he is let out (`OnFootCell`). */
  deliver(x: number, z: number, yaw: number, held: HeldIn | null = null): void {
    if (this.flow.phase !== "arrested") return;
    this.cell.end();
    // After a ride the car brought to him is the one he last drove, not the one he rode in.
    const car = this.ride.rode ? this.host.drivenCar() : this.flow.car;
    if (this.host.runsCars() && this.host.desk()?.drivenByOther(car) !== true && !this.host.freshCarNear(car, x, z, yaw)) this.host.respawn();
    this.arrivingFor = 0;
    this.standFree(x, z, yaw, car, held);
    if (this.isBlind) this.cam.cut();
  }

  /** He climbed out of the crashed police car, or the host's law says so, at (x, z) facing `yaw`: he stands there with the controls his again, and his own car stays where he left it. */
  free(x: number, z: number, yaw: number): void {
    if (this.flow.phase === "arrested") this.standFree(x, z, yaw, this.ride.rode ? this.host.drivenCar() : this.flow.car);
  }

  /** The law's cops have him no more: he stands at (x, z) facing `yaw`, or in the cell he is `held` in; `car` is the one that is his. */
  private standFree(x: number, z: number, yaw: number, car: number, held: HeldIn | null = null): void {
    this.outFor = Infinity;
    this.flow.car = car;
    this.ride.rode = false;
    if (held === null ? this.standOut(x, z, yaw, car) : this.standOut(held.x, held.z, held.yaw, car, held.y)) {
      // Let go before his cop ever led him, he still has the seat he was pulled out of.
      if (!this.ride.waiting) this.giveUpSeat();
      if (held === null) this.flow.released();
      else this.cell.enter(held);
      return;
    }
    this.reset();
    this.host.seat.mode = "drive";
  }

  /** The car that is his when he leaves a room he was a guest in: the one he is climbing out of or into, else the one he sits in (as a passenger too), else the one he last drove. */
  get keptCar(): number {
    const { phase, car } = this.flow;
    if (phase === "exiting" || phase === "entering") return car;
    const seated = this.flow.active ? -1 : (this.host.desk()?.myCar() ?? -1);
    return seated >= 0 ? seated : this.host.drivenCar();
  }

  /** He has left the room, car 0 now the one he keeps: his climb or walk goes on from it and no host's answer is waited for. The law that had him stays behind, so he stands free where it got to with him. */
  leaveRoom(): void {
    const { ragdolls, seat } = this.host;
    const viewed = this.host.cars()[seat.carIndex] ?? this.host.cars()[0]!;
    if (!this.flow.active && this.ride.seatedAsPassenger()) seat.mode = "drive";
    this.ride.reset();
    if (this.flow.active) this.flow.car = 0;
    if (seat.carIndex >= 0) seat.carIndex = 0;
    this.held(false);
    if (this.flow.phase !== "arrested") return;
    const walking = ragdolls.walkerTorso(_torso);
    const at = walking ? _torso : viewed.group.position;
    this.deliver(at.x, at.z, walking ? ragdolls.walker.facing : viewed.yaw);
  }

  /** View (V, T, C, the pad's B, the HUD's camera) on foot: follow, over his shoulder, his eyes, and round. Nothing while he climbs in or out. */
  cycleView(): void {
    if (this.flow.phase === "onFoot") this.cam.cycle();
  }

  get active(): boolean {
    return this.flow.active;
  }

  /** The index of the car he drove and left, which he may get back into, while he is out or climbing in or out; -1 while he is in a seat, and on a passenger's trip and the walk after it (that car is another's). */
  get away(): number {
    return this.flow.active && !this.ride.passenger && !this.ride.rode ? this.flow.car : -1;
  }

  /**
   * Back in the seat, nothing out: a scene reset has emptied the world. In the open world the seat table has him at his own wheel again; a passenger caught
   * mid-climb out stands on foot at his door instead (`standAtDoor`), or at the wheel of his own car where no walker can be started.
   */
  reset(): void {
    this.cell.end();
    this.outFor = Infinity;
    this.arrivingFor = Infinity;
    this.held(false);
    const desk = this.host.desk();
    desk?.tripEnded();
    if (this.ride.passenger && this.flow.phase === "exiting" && desk?.myCar() === -1) {
      if (this.standAtDoor()) return;
      this.backAtWheel();
      return;
    }
    const wheel = (this.ride.passenger ? -1 : desk?.respawnMine()) ?? -1;
    // After a ride the view is still on the car he rode in: it goes with him to the wheel he is given.
    const rode = this.ride.rode;
    this.flow.reset();
    this.endView();
    this.refusal = null;
    this.reach = false;
    this.ride.reset();
    if (rode && wheel >= 0) this.ride.take(wheel, SEAT_DRIVER);
  }

  /** His climb out was cut short: he stands on foot at the door he was leaving by, his walker started. False where no walker can be started. */
  private standAtDoor(): boolean {
    const car = this.host.cars()[this.flow.car];
    if (!car) return false;
    car.group.getWorldDirection(_forward);
    doorSpot(car, _spot, this.ride.side);
    if (this.host.ragdolls.startWalker(_spot, detAtan2(_forward.x, _forward.z), { cop: false, look: this.host.look() }) < 0) return false;
    this.flow.released();
    this.ride.gotOut();
    this.refusal = null;
    this.reach = false;
    this.cam.unframe();
    return true;
  }

  /** No walker could be started: the trip is over and he is at the wheel (a guest asks the host for one) of the car the seat table gives him (his own, or the one he last drove), the view and the wheel on it. */
  private backAtWheel(): void {
    const car = this.host.desk()?.respawnMine() ?? -1;
    this.flow.reset();
    this.endView();
    this.refusal = null;
    this.reach = false;
    this.ride.reset();
    if (car >= 0) this.ride.take(car, SEAT_DRIVER);
    // A guest's host unseated him when it let him out and seats nobody on its own: the reset the R key sends has it seat him.
    else if (this.host.guest()) this.host.respawn();
  }

  /** A keydown: true when the director took it (the control, or a seat key that means nothing on foot). */
  key(e: KeyboardEvent): boolean {
    if (!this.host.available()) return false;
    if (this.armed() && this.arms.key(e.code)) return true;
    if (this.cell.index >= 0 && e.code === SEAT_KEYS.interact) {
      this.cell.ask();
      return true;
    }
    if (e.code === SEAT_KEYS.interact && this.host.openWorld() && this.usesDoor()) {
      this.press();
      return true;
    }
    if (this.armed() && e.code === SEAT_KEYS.interact) {
      this.interact.press();
      return true;
    }
    if (this.armed() && e.code === SEAT_KEYS.dance) {
      this.interact.dance();
      return true;
    }
    if (this.armed() && e.code === TETHER_KEYS.letGo) {
      this.hands.letGo();
      return true;
    }
    if (e.code === SEAT_KEYS.onFoot || (e.code === SEAT_KEYS.onFootOpenWorld && this.host.openWorld())) {
      e.preventDefault();
      this.press();
      return true;
    }
    if (this.flow.active && e.code === SEAT_KEYS.camera) {
      this.cycleView();
      return true;
    }
    if (e.code === SEAT_KEYS.jump && this.flow.phase === "onFoot") {
      this.jump();
      return true;
    }
    if (e.code === SEAT_KEYS.reset && this.resetsToCar) return false;
    if (!this.flow.active || !SWALLOWED_KEYS.includes(e.code)) return false;
    return e.code !== SEAT_KEYS.stepOut || !this.host.racing();
  }

  /** Whether the interact control is the door's now: he sits in a car, or stands at one he would sooner get into than act on what is by it. */
  private usesDoor(): boolean {
    if (this.flow.phase === "onFoot") return this.doorFirst || this.fights();
    return this.flow.active || this.seatedIndex() >= 0;
  }

  /** The jump control goes down: on his feet he leaps by what is ahead of him (`Walker.jump`), lying or seated he gets up, and what else he is busy with (a hand on a cat) goes on. */
  private jump(): void {
    if (this.interact.takesJump()) return;
    const { walker } = this.host.ragdolls;
    if (!walker.jump() && !this.isHeld) walker.ask();
  }

  /** The jump control is down. A finger's button is among the pad's too, and the touch strip's weapon button is the pad's jump. */
  private isJumpHeld(): boolean {
    const { keys, pad, touch } = this.host;
    return keys.has(SEAT_KEYS.jump) || ((pad.held & ~touch.held & JUMP_BUTTON) | (touch.held & TOUCH_JUMP_BUTTON)) !== 0;
  }

  /** Whether the let-go control is among the buttons `pressed`, `touched` of them by a finger: the pad's B or the touch strip's own. */
  lettingGo(pressed: number, touched: number): boolean {
    return (pressed & ~touched & LET_GO_BUTTON) !== 0 || (pressed & touched & TOUCH_LET_GO_BUTTON) !== 0;
  }

  /** The pad buttons that went down this poll, `touched` of them raised by a finger on the touch strip: true when none is left for the seat (the control, and on foot the seat's buttons). */
  padPress(pressed: number, touched: number): boolean {
    if (!this.host.available()) return false;
    const byTouch = pressed & touched;
    const byPad = pressed & ~byTouch;
    if (this.armed() && (byTouch & TOUCH_WEAPON_BUTTON) !== 0) this.arms.cycle(1);
    if (this.flow.phase === "onFoot" && ((byPad & JUMP_BUTTON) | (byTouch & TOUCH_JUMP_BUTTON)) !== 0) this.jump();
    if ((pressed & ON_FOOT_BUTTON) !== 0) this.press();
    const acts = ((byPad & INTERACT_BUTTON) | (byTouch & TOUCH_ACT_BUTTON)) !== 0;
    if (acts && this.cell.index >= 0) this.cell.ask();
    const interacts = acts && this.armed();
    // A finger's button is named for the thing: the door has its own.
    if (interacts && (byPad & INTERACT_BUTTON) !== 0 && this.usesDoor()) this.press();
    else if (interacts) this.interact.press();
    if (this.armed() && (byPad & DANCE_BUTTON) !== 0) this.interact.dance();
    const letsGo = this.armed() && this.lettingGo(pressed, touched) && this.hands.letGo();
    if (this.flow.active && ((byPad & VIEW_BUTTON) | (byTouch & TOUCH_VIEW_BUTTON)) !== 0) this.cycleView();
    // The touch strip's Pause in a race raises the pad's View: it still pauses.
    const pauses = this.host.racing() ? byTouch & VIEW_BUTTON : 0;
    const swallowed = SWALLOWED_BUTTONS & ~pauses & (this.resetsToCar ? ~RESET_BUTTON : -1);
    return letsGo || interacts || (pressed & ON_FOOT_BUTTON) !== 0 || (this.flow.active && (pressed & swallowed) !== 0);
  }

  /** The control was pressed: judge it, ask the seats (the host's, for a guest) and carry out what they allow, remember what was refused. */
  private press(): void {
    if (this.flow.phase === "arrested") {
      if (this.host.canBreakOut()) this.host.breakOut();
      return;
    }
    if (this.isHeld) return;
    const sense = this.senseWorld();
    // Pressing for a wheel somebody holds on to does not wait for the host's word on the last press.
    if (sense === null || (this.ride.waiting && !this.fights())) return;
    const step = this.flow.judge(sense);
    if (step === "refused") {
      this.refuseFor(this.flow.refusal);
      return;
    }
    const asked = this.ride.ask(step, sense.car);
    if (asked === "refused") {
      this.refuseFor(this.ride.refusal);
      return;
    }
    this.refusal = null;
    if (asked === "begin") this.begin(step, sense.car);
  }

  /** Whether he has hold of a wheel somebody else holds on to. */
  private fights(): boolean {
    const desk = this.host.desk();
    return desk !== null && desk.grip() > 0;
  }

  private refuseFor(why: OnFootRefusal | null): void {
    if (why === "holdsOn") this.faceCar(this.ride.car);
    this.refusal = why;
    this.refusalLeft = REFUSAL_SECONDS;
  }

  /** The seats agreed: the climb out (`exitStarted`) or in of car `car` starts. */
  private begin(step: OnFootStep, car: number): void {
    this.flow.start(step, car);
    if (step === "exitStarted") this.beginExit();
    else this.beginEnter();
  }

  /** The index of the car he sits in and may leave: at the driver's seat the one the seat drives while its driver is still in it (a thrown-out one has nobody to get out), at any other the one the seat table gives him. -1 otherwise. */
  private seatedIndex(): number {
    const { seat } = this.host;
    const desk = this.host.desk();
    if (desk !== null && desk.myCar() >= 0) return desk.myCar();
    const car = this.host.cars()[seat.carIndex];
    return seat.mode === "drive" && car && car.driverOut === null ? seat.carIndex : -1;
  }

  /** What the flow needs to know: in a seat, the car and whether its door has room; on foot, whether a car's door is in reach. Null while the seat is not his to leave. */
  private senseWorld(): OnFootSense | null {
    const { ragdolls } = this.host;
    const cars = this.host.cars();
    const sense = this.sense;
    if (this.flow.phase === "inCar") {
      const index = this.seatedIndex();
      const car = cars[index];
      if (!car) return null;
      const desk = this.host.desk();
      sense.car = index;
      // A driver of the city's stops for a passenger who wants to get out: the seats see to it.
      sense.speed = desk !== null && desk.ridesAlong() ? 0 : car.velocity.length();
      // The seat table names his door (his own side's, or the far one when that has no room); a car it does not list him in is judged by its driver's door, as outside the open world.
      sense.doorBlocked = desk === null || desk.myCar() < 0 ? doorBlocked(cars, car, ragdolls.poles) : desk.myExitSide() === 0;
      return sense;
    }
    sense.doorBlocked = false;
    if (!ragdolls.walkerTorso(_torso) || (this.host.desk() === null && !cars[this.flow.car])) return null;
    sense.car = this.carInReach(cars);
    sense.speed = sense.car < 0 ? 0 : this.speed[0]!;
    return sense;
  }

  /** The car whose door he is at (torso in `_torso`; the door goes to `ride.side`): in the open world any car with a seat he may take, elsewhere only his own; -1 when none. Its speed goes to `speed[0]`. */
  private carInReach(cars: readonly DeformableCar[]): number {
    if (this.host.desk() !== null) return this.ride.reach(_torso, this.speed);
    return doorInReach(cars[this.flow.car]!, _torso, this.speed) ? this.flow.car : -1;
  }

  private beginExit(): void {
    const { ragdolls, seat } = this.host;
    const car = this.host.cars()[this.flow.car]!;
    car.group.getWorldDirection(_forward);
    doorSpot(car, _spot, this.ride.side);
    if (ragdolls.startWalker(_spot, detAtan2(_forward.x, _forward.z), { cop: false, look: this.host.look() }) < 0) {
      this.backAtWheel();
      return;
    }
    if (!this.ride.passenger) seat.esc();
    this.cam.unframe();
  }

  private faceCar(index: number): void {
    const { walker } = this.host.ragdolls;
    const car = this.host.cars()[index];
    if (car && this.host.ragdolls.walkerTorso(_torso)) walker.heading = detAtan2(car.group.position.x - _torso.x, car.group.position.z - _torso.z);
  }

  private beginEnter(): void {
    const { ragdolls, seat } = this.host;
    const car = this.host.cars()[this.flow.car]!;
    ragdolls.walker.command = 0;
    this.hands.setAside(car);
    this.faceCar(this.flow.car);
    this.ride.passenger = this.ride.seatedAsPassenger();
    this.ride.rode = false;
    // A car that is not the one he left: the seat and the engine follow him to it now, so the one he left is empty from here.
    if (this.ride.passenger) seat.focus(this.flow.car);
    else {
      this.host.adopt(this.flow.car);
      if (seat.carIndex !== this.flow.car) seat.focus(this.flow.car);
    }
    if (this.host.desk() !== null) this.host.sitDown(entrySeat(this.ride.side));
  }

  /** The seat no longer follows his car (a race put him to watching, a scene took it), or his car is gone from play: the trip is over and he is in the seat's follow. */
  private lost(): boolean {
    const car = this.host.cars()[this.flow.car];
    return !car || !inPlay(car) || this.host.seat.carIndex !== this.flow.car;
  }

  /** Once per frame, before the ragdoll world steps: the driving controls into the walker's pace, the flow's clock. */
  frame(wallDt: number): void {
    const flow = this.flow;
    this.refusalLeft = Math.max(0, this.refusalLeft - wallDt);
    this.arrivingFor += wallDt;
    this.arms.pad(this.host.pad, this.host.touch, this.host.available());
    this.arms.frame(wallDt);
    // Led on foot he is in cuffs; on foot otherwise only a cop's grip is his figure's business (below).
    const isLed = flow.phase === "arrested" && this.cell.index < 0 && !this.isOut && this.host.ragdolls.walker.active;
    const climbs = isLed && this.interact.comesDown(wallDt);
    if (climbs) this.steer.unseed();
    else if (isLed) this.interact.grasped(GRASP.cuffed, wallDt);
    else {
      if (!this.isHeld) this.interact.letGo();
      if (!this.armed()) this.interact.release();
    }
    this.steer.laden = this.hands.load.index >= 0;
    this.steer.atDoor = this.reach;
    // Both hands on whoever holds on to his wheel.
    this.host.ragdolls.walker.holds(this.fights() ? HELD.litterBin : this.armed() || this.steer.laden ? this.hands.held : HELD.none, this.hands.use);
    this.overhear(wallDt);
    this.settle(wallDt);
    if (!flow.active) {
      this.ride.follow();
      const { carIndex } = this.host.seat;
      if (this.host.guest() && this.host.cars()[carIndex] !== undefined && this.ride.unseated(wallDt)) this.begin("exitStarted", carIndex);
      return;
    }
    const { ragdolls } = this.host;
    if (flow.phase === "arrested") {
      if (this.isOut) this.goUnder(wallDt);
      if (climbs || this.isOut) return;
      if (this.cell.index < 0) this.led();
      else {
        if (this.host.available()) this.steer.walk(wallDt, false);
        else ragdolls.walker.command = 0;
        if (this.cell.served(wallDt) || !ragdolls.walker.active) flow.released();
      }
      return;
    }
    if (!ragdolls.walker.active || this.lost()) {
      ragdolls.stopWalker();
      this.reset();
      return;
    }
    if (flow.phase === "onFoot") {
      this.interact.isSeen = this.footView !== "first";
      if (this.host.available() && this.isJumpHeld()) ragdolls.walker.holdsJump();
      if (!this.host.available()) ragdolls.walker.command = 0;
      if (this.isHeld) this.interact.grasped(this.host.available() && this.steer.pullsHard() ? GRASP.pulls : GRASP.held, wallDt);
      if (this.host.available() && (this.isHeld || !this.armed() || !this.interact.hold(wallDt))) this.steer.walk(wallDt, this.armed());
      this.runDown();
    } else ragdolls.walker.command = 0;
    const car = flow.car;
    this.finish(flow.tick(wallDt), car);
    const at = flow.phase === "onFoot" && ragdolls.walkerTorso(_torso) ? this.carInReach(this.host.cars()) : -1;
    this.reach = at >= 0;
    this.doorFirst = this.reach && this.armed() && this.isDoorFirst(this.host.cars()[at]!);
  }

  /** Whether the door of `car`, in reach of him (`_torso`), is what he faces most. */
  private isDoorFirst(car: DeformableCar): boolean {
    doorSpot(car, _spot, this.ride.side);
    return this.interact.yieldsTo(car.group.position.x - _torso.x, car.group.position.z - _torso.z, hypot2(_spot.x - _torso.x, _spot.z - _torso.z), this.doorFirst);
  }

  /** Somebody by the name of `name` calls `line` to him, or cries it near him, and somebody else says `answer` to it. */
  calledTo(name: string, line: string, answer: FootHud["said"] = null): void {
    this.shouts.say(name, line, answer);
  }

  /** What is called out to him where he is, on foot or in a car. */
  private overhear(wallDt: number): void {
    if (!this.host.openWorld()) {
      this.shouts.hush();
      return;
    }
    const car = this.host.cars()[this.host.seat.carIndex];
    if (this.flow.active ? !this.host.ragdolls.walkerTorso(_torso) : car === undefined) return;
    const at = this.flow.active ? _torso : car!.group.position;
    this.shouts.frame(wallDt, this.host.people().city, at.x, at.z);
    const word = this.host.people().takeCopWord();
    if (word !== null) this.shouts.say(word.name, word.line);
  }

  /** A car moving fast enough over a man on his feet (`runsDown`, the lawn guards' and the VIP's rule) throws him with the same launch (`fell`): he goes ragdoll. One who already lies is not thrown again (a guest's body is judged the same, `OpenWorldPlayers.step`): a car that reaches him moves him as a solid does. */
  private runDown(): void {
    if (this.host.openWorld() && this.host.guest()) return;
    const { ragdolls } = this.host;
    const walker = ragdolls.walker;
    if (!walker.up || walker.sinceStruck < STRIKE_COOLDOWN || !ragdolls.walkerTorso(_torso)) return;
    const ground = activeGround().heightAt(_torso.x, _torso.z, _torso.y);
    if (ground === NO_FLOOR) return;
    const cars = this.host.cars();
    const feet = footing(_torso.y, ground);
    for (let i = 0; i < cars.length; i++) {
      if (!runsDown(cars[i]!, _torso.x, _torso.z, feet)) continue;
      ragdolls.knockWalker(fell(cars[i]!, i, -1, _torso.x, ground, _torso.z, detSin(walker.facing), detCos(walker.facing), this.strike));
      return;
    }
  }

  private finish(step: OnFootStep, car: number): void {
    if (step === "seated") this.seated(car);
    else if (step === "standing") this.ride.gotOut();
  }

  /** In the seat: he leaves the pool and the wheel of car `index`, the one he left, is in his hands. */
  private seated(index: number): void {
    const { ragdolls, seat } = this.host;
    const desk = this.host.desk();
    // The seat was taken from him as he climbed (the car's driver was thrown out): he stands at its door.
    if (desk !== null && desk.myCar() < 0) {
      this.flow.thrownOut(index);
      seat.focus(index);
      this.ride.gotOut();
      this.cam.unframe();
      return;
    }
    this.endView();
    ragdolls.stopWalker();
    // Back in a car his driver was thrown out of: he is its driver again. In the open world the seat table has seated him (`OpenWorldSeats.getIn` made it driven again); a client's car elsewhere is the host's to say, so for him it is the reset a driver has.
    const car = this.host.cars()[index];
    if (!this.ride.passenger && car && car.driverOut !== null && desk === null) {
      if (this.host.runsCars()) car.driverOut = null;
      else this.host.respawn();
    }
    seat.focus(index);
    if (!this.ride.passenger) seat.mode = "drive";
    else if (desk !== null && desk.ridesAlong()) {
      const said = this.host.companyLine(index);
      if (said !== null) this.shouts.say(said.name, said.line);
    }
    this.reach = false;
    this.ride.reset();
  }

  /** The host has put a guest who asked for a car at the wheel of one: he sits there, or gives it up when the law has him by now. */
  private takeGivenWheel(): void {
    const car = this.host.desk()?.myCar() ?? -1;
    if (this.flow.phase === "arrested") this.giveUpSeat();
    else {
      this.host.adopt(car);
      this.sitAtWheel(car);
    }
  }

  /** A guest waits for the host: begins what its answer allows, or shows why it was refused. In custody he begins nothing and gives up a seat the answer gave him. */
  private settle(wallDt: number): void {
    if (this.host.guest() && this.flow.phase === "onFoot") this.ride.shedSeat(wallDt);
    if (this.ride.wheelGiven()) {
      this.takeGivenWheel();
      return;
    }
    const step = this.ride.settle(wallDt);
    if (step === "none") return;
    if (this.flow.phase === "arrested") this.giveUpSeat();
    else if (step === "refused") this.refuseFor(this.ride.refusal);
    else this.begin(step, this.ride.car);
  }

  /** The camera on him (`OnFootCamera`), or drawing back round his car while he climbs in. True while it is his. */
  aim(wallDt: number): boolean {
    if (!this.flow.active || !this.host.ragdolls.walkerTorso(_torso)) return false;
    _torso.y -= this.interact.eyeDrop();
    if (this.flow.phase === "entering") this.cam.drawBack(wallDt, _torso, this.host.cars()[this.flow.car]);
    else this.cam.aim(wallDt, _torso, this.arms.aiming, this.armed() && this.arms.heldOut());
    if (this.arrivingFor < ARRIVE_SECONDS && this.host.isRoomBuilt(_torso.x, _torso.z)) this.arrivingFor = Infinity;
    return true;
  }

  /** The trip's camera is over: the car's view back, his head drawn again. */
  private endView(): void {
    this.steer.unseed();
    this.cam.end();
  }

  /** The HUD's read of the trip, or null where the control does nothing: the scene does not offer it, or he neither sits at a wheel he may leave nor is out. */
  hud(): FootHud | null {
    if (!this.host.available() || (!this.flow.active && this.seatedIndex() < 0)) return null;
    return {
      out: this.flow.active,
      prompt: this.prompt(),
      refusal: this.refusalText(),
      arms: this.arms.hud(),
      thing: this.armed() ? this.hands.hud(this.arms.aiming) : null,
      wheel: this.arms.wheelHud(),
      act: this.cell.index >= 0 ? this.cell.words() : this.armed() ? this.interact.act() : null,
      seated: this.armed() && this.interact.seated,
      door: this.doorHud(),
      said: this.shouts.said ?? this.interact.talk.said,
      resetHold: this.resetHold,
    };
  }

  /** What the control does at the door he stands at, when it is one of a car somebody drives, and how a fight for the wheel stands. */
  private doorHud(): FootHud["door"] {
    const grip = this.host.desk()?.grip() ?? 0;
    if (grip > 0) return { verb: "Hold", text: HOLD_ON_TEXT, grip: Math.ceil(Math.min(1, grip) * GRIP_SHOWN) / GRIP_SHOWN, seated: !this.flow.active, first: true };
    if (this.flow.phase !== "onFoot" || !this.reach || !this.armed() || this.refusalText() !== null) return null;
    return { ...ENTRY_TEXT[this.ride.entry]!, grip: 0, seated: false, first: this.doorFirst };
  }

  /** Why the control just refused, for `REFUSAL_SECONDS`; null otherwise. */
  private refusalText(): string | null {
    if (this.refusalLeft <= 0 || this.refusal === null || REFUSAL_TEXT[this.refusal] === "") return null;
    return this.refusal === "noCarInReach" ? this.noCarText() : REFUSAL_TEXT[this.refusal];
  }

  /** What he is told when no car's door is in reach: his own car's driver's door in the other scenes, any car's door in the open world. */
  private noCarText(): string {
    return this.host.desk() !== null ? OW_NO_CAR_TEXT : REFUSAL_TEXT.noCarInReach;
  }

  private arrestText(): string {
    const why = this.host.arrestedFor();
    return why === "" ? ARRESTED_TEXT : `${ARRESTED_TEXT}: ${why}`;
  }

  /** The line under the view: what the control does here, or why it just refused. Null when there is nothing to say. */
  prompt(): string | null {
    const refused = this.refusalText();
    if (refused !== null) return refused;
    if (!this.host.available()) return null;
    const key = !this.host.openWorld() ? "Enter" : this.usesDoor() ? "E, F" : "F";
    if (this.flow.phase === "arrested") return this.host.canBreakOut() ? `${key} or Y: climb out and run` : this.arrestText();
    if (this.isHeld) return HELD_TEXT;
    if (this.flow.phase === "onFoot") return this.fights() ? `${key} or Y: ${HOLD_ON_TEXT}` : this.reach ? `${key} or Y: ${ENTRY_TEXT[this.ride.entry]!.text}` : this.noCarText();
    if (this.fights()) return `W or RT: ${HOLD_ON_TEXT}`;
    if (this.seatedIndex() < 0) return null;
    return `${key} or Y: get out${this.host.desk()?.ridesAlong() === true ? " · W or RT: grab the wheel" : ""}`;
  }
}
