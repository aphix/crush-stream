import * as THREE from "three";
import { DeformableCar } from "../vehicle/car.ts";
import { BOOST, carRuns } from "../vehicle/car-drive.ts";
import { KPH_PER_MS } from "../kernel/constants.ts";
import { PISTON_ORBIT_RATE, pistonBearing } from "../present/engine-pistons.ts";
import type { SoundMat } from "../present/hit-sound.ts";
import { STEEL } from "./engine-audio-feed.ts";
import { derbyBoxMat } from "./engine-audio-cues.ts";
import { carFellOffRim, edgeAction, fleetEmptied, layoutFleet, layoutDerby, MAX_CARS, respawnSlot } from "../scenes/fleet.ts";
import { RANGE, RANGE_GROUND } from "../scenes/range.ts";
import { LAB_PRESET } from "../scenes/constants.ts";
import { makeRangeArt } from "../present/range-art.ts";
import { LAB_LIGHT, LabArt } from "../present/lab-art.ts";
import { LabFlick } from "./lab-flick.ts";
import { Garage } from "./garage.ts";
import { GARAGE } from "../present/garage-art.ts";
import { Showcase } from "./showcase.ts";
import { EyeStop } from "./showcase-eye.ts";
import { eyeOf } from "../present/free-cam-pose.ts";
import { SHOWCASE_CAR, SHOWCASE_CAR_YAW, SHOWCASE_EYE, SHOWCASE_LIGHT, SHOWCASE_VIEW, type ShowcaseArt } from "../present/showcase-art.ts";
import { STYLE_CLASS } from "../vehicle/vehicle-classes.ts";
import { ownLook } from "../present/driver-look.ts";
import { heldPose, type LabPresetId } from "../scenes/lab.ts";
import { CORKSCREW } from "../scenes/corkscrew.ts";
import { stackShot } from "../scenes/stack-rig.ts";
import { activeGround, DISC_GROUND, setGround } from "../world/ground.ts";
import { armSolids } from "../world/surfaces.ts";
import { type ContactHit, scatterRampBalls } from "../scenes/engine-props.ts";
import { foldPole, RIG_BALL_FIRST, RIG_POLE_FIRST, shatterBall } from "../scenes/rig-solids.ts";
import { propContact, sideContact, type PropHits } from "../contact/prop-contact.ts";
import { DERBY_RADIUS } from "../scenes/derby-arena.ts";
import { DERBY_FREE_PROPS } from "../scenes/derby-ground.ts";
import type { RaceCommand } from "../match/types.ts";
import type { WeatherChoice } from "../world/openworld/weather.ts";
import { OWN_FIELD_SCENES, SOLO_SCENES, type SceneId } from "../scenes/scene-id.ts";
import { mulberry32 } from "../world/placements.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-course.ts";
import { celStrength } from "../present/scene-fade.ts";
import { EngineMinigames } from "./engine-minigame-commands.ts";
import type { DerbyCarFlag } from "../match/derby.ts";
import { LAB_SHOT, planLabShot } from "./lab-shot.ts";
import { laterImpact, SLOMO_HELD, SLOMO_HOLD, struck } from "../match/phase.ts";
import { countsAsImpact } from "../match/highlights.ts";
import { MINIGAME_MODE } from "../scenes/minigame-constants.ts";
import { FADE_SECONDS } from "../present/fade-doors.ts";
import type { SimPacer } from "./sim-pace.ts";

const _v = new THREE.Vector3();
/** A player struck down sees black in half a second: so much slower than a scene's switch (`FADE.calm`). */
const BLACKOUT_RATE = 0.4;

/** What the page is told of a scene that loads in play: when it is about to be seen, and when it runs evenly. */
type SceneLoad = { opened: Promise<void>; settled: Promise<void> };

/** Race commands a netplay client may run: viewing only (the host starts, pauses and ends races). */
const CLIENT_RACE_COMMANDS: ReadonlySet<RaceCommand["type"]> = new Set(["fullUi", "cycle", "watch", "spectate"]);

export abstract class EngineScenes extends EngineMinigames {
  /** The frame's pacer (`CrashEngine.pace`): every attempt starts from a fresh one (`restartCrash`). */
  abstract readonly pace: SimPacer;
  /** The corkscrew's car this run: not yet flown, in the air, or down again (`EngineRigs.watchCorkscrew`). */
  protected corkFlight: "ground" | "air" | "down" = "ground";
  /** Tells when the showcase's free eye has come to rest (`followShowcaseEye`). */
  protected readonly eyeStop = new EyeStop();
  /** The showcase eye's pose the URL carries (`cam=`): set when the eye comes to rest or a link names one, gone when the scene is entered anew. */
  protected showcaseCam: readonly number[] | null = null;
  /** The sandbox's own far plane (m) and fog density, kept while the showcase draws at its own (`SHOWCASE_VIEW`). */
  private sandboxView: { far: number; density: number } | null = null;

  /** The fleet props are the host's (netplay), and ignored while the press, a rig, the range, the Lab or the race owns the pad (the HUD locks them too). */
  private get fleetPropsLocked(): boolean {
    return this.net.client || this.rigScene || this.showRange || this.showLab || this.showGarage || this.showShowcase || this.race.active;
  }

  toggleBarrier(): void {
    if (this.fleetPropsLocked) return;
    this.showBarrier = !this.showBarrier;
    if (this.derbyMode) {
      this.setDerby(false);
      this.randomizeAndReset();
    } else {
      this.barrier.group.visible = this.showBarrier;
      if (this.showBarrier && this.showRamps) {
        this.barrier.yaw = this.ramps.group.rotation.y;
        this.barrier.group.rotation.y = this.barrier.yaw;
      } else if (this.showBarrier) this.barrier.orient(this.carA.group.position);
      this.ramps.place(this.barrier.yaw, this.showBarrier ? this.barrier : null);
    }
    this.tryUnlockAudio();
    this.emitHud();
  }

  toggleBalls(): void {
    if (this.fleetPropsLocked) return;
    this.showBalls = !this.showBalls;
    if (this.derbyMode) {
      this.setDerby(false);
      this.randomizeAndReset();
    } else {
      scatterRampBalls(this.balls, this.showBalls, this.sceneRng(1));
    }
    this.tryUnlockAudio();
    this.emitHud();
  }

  toggleRamps(): void {
    if (this.fleetPropsLocked) return;
    this.showRamps = !this.showRamps;
    if (this.derbyMode) {
      this.setDerby(false);
      this.randomizeAndReset();
    } else {
      // The fleet's spawns keep clear of its ramps (`layoutFleet`): the run's seed is laid out again, with the ramps end-on to car A.
      const pinned = this.pinnedSeed;
      this.pinnedSeed = pinned ?? this.sceneSeed;
      try {
        this.randomizeAndReset();
      } finally {
        this.pinnedSeed = pinned;
      }
    }
    this.tryUnlockAudio();
    this.emitHud();
  }

  /** Off for probes and scripts that read the new scene right after a toggle; the shared link, the net and the boot never fade (`applyScene`). */
  fadeScenes = true;
  private veilBlack = 0;
  /** The black his own view jumps behind (`blink`): 1 at the jump, then back to nothing. */
  private jumpBlack = 0;

  /** His view has jumped (a reset, waking elsewhere, another car): black at once, and back from it in `FADE_SECONDS` once he sees (`isBlind`). */
  protected blink(): void {
    this.jumpBlack = 1;
    // This frame is drawn from there already.
    this.showVeil(1);
  }

  /** Seconds until his own car is put elsewhere, which his view goes black before; Infinity when it is not about to be. */
  protected jumpIn(): number {
    return Infinity;
  }

  /** Scene picker (HUD, keys): every pick goes through here; picking the scene in play (or on its way) goes back to the fleet. The switch waits for the transition's black frame, and a pick mid-transition retargets it. */
  protected setScene(next: SceneId): void {
    // A room refuses the single-player scenes; a public room, which runs the race or derby its name says, refuses Survival too (a private room's host may run it as a team). A host in the lobby picks its game in the session panel, not here.
    if (this.net.client || this.net.status().gate !== null || (this.net.inRoom && (SOLO_SCENES[next] || (next === "survival" && this.net.status().public !== null)))) return;
    if (next === (this.sceneFade.pending ?? this.sceneId)) next = "fleet";
    if (this.fadeScenes && !this.warming) {
      this.sceneFade.request(next);
      // A room's race runs on whoever still loads: its players get the fade's own short black.
      if (this.loopDraws && !this.net.inRoom) this.tellSceneLoad();
      this.emitHud();
    } else this.applyScene(next, true);
  }

  /** The page hears of every scene picked in play out of a room, to cover one that loads for long. */
  onSceneLoad(listener: (load: SceneLoad) => void): void {
    this.sceneLoadHeard = listener;
  }
  private sceneLoadHeard: ((load: SceneLoad) => void) | null = null;
  private sceneOpened: () => void = () => {};

  private tellSceneLoad(): void {
    this.sceneAsked();
    // Executor form: the tsconfig lib predates `Promise.withResolvers`.
    const opened = new Promise<void>((resolve) => (this.sceneOpened = resolve));
    const settle = async (): Promise<void> => {
      await opened;
      await this.framesSettle();
    };
    this.sceneLoadHeard?.({ opened, settled: settle() });
  }

  /** The scene picked in play is in: its first frames are drawn behind the black, then he sees it. */
  private async openScene(): Promise<void> {
    const opened = this.sceneOpened;
    this.sceneBuilt();
    this.sceneFade.cover();
    await this.openBehindBlack();
    opened();
  }

  protected stepSceneFade(wallDt: number): void {
    const fade = this.sceneFade;
    // The Lab and the garage are single player: a room (hosted or joined) takes the player back to the fleet. So does a guest's own Survival run: a hosted one is the host's.
    if ((SOLO_SCENES[this.sceneId] || (this.sceneId === "survival" && this.net.client && !this.race.mirrored)) && this.net.inRoom) {
      this.setRace(false);
      if (SOLO_SCENES[this.sceneId]) {
        // A pick's own steps (`applyScene`): the free eye and a scene's lens go with it, and the scene's lights and props (`leaveScene`).
        this.leaveScene("fleet");
        this.view.leaveFree();
        this.view.setLens(null);
        this.sceneId = "fleet";
        this.ensureCars(this.sandboxField());
        this.followSceneTypes();
      }
      this.randomizeAndReset();
      this.emitHud();
    }
    // The canvas-only tiers have no cel pass: they fade to black and back alone.
    const calm = this.clock.reduceMotion || this.cine.tier === "off" || this.cine.tier === "minimal";
    const next = fade.frame(wallDt, calm, this.warmsInFlight > 0);
    if (next !== null) {
      try {
        this.applyScene(next, true);
      } finally {
        // A switch that throws must not leave the page covered.
        if (this.sceneLoading) void this.openScene();
      }
    }
    // The Lab is flicked and the garage posed, never followed or driven: a tap by a car (`watchCar`), Q/E or LB/RB would follow it
    // and a pedal press then drive it, each taking the view off the shot and onto the car. Here, after the input and the switch, before the step and the camera.
    if (this.showLab || this.showGarage || this.showShowcase) this.seat.clear();
    this.cine.post.cel = celStrength(this.celLook, fade.cel);
    const isBlind = this.isBlind();
    this.blackout.frame(wallDt * BLACKOUT_RATE, true, isBlind);
    this.jumpBlack = Math.max(this.jumpBlack - (isBlind ? 0 : wallDt / FADE_SECONDS), Math.min(1, 1 - this.jumpIn() / FADE_SECONDS), 0);
    this.showVeil(Math.max(fade.black, this.blackout.black, this.jumpBlack));
  }

  /** Black is a DOM veil over the canvas and the HUD at every tier; written only while it changes. */
  private showVeil(black: number): void {
    if (black === this.veilBlack) return;
    this.veilBlack = black;
    this.veil.style.opacity = black > 0 ? String(black) : "";
  }

  /** Lifts what black this engine has on the veil. */
  protected dropVeil(): void {
    this.showVeil(0);
  }

  /** What a scene leaves behind when `next` is entered: the workshop's lights go with the Lab, the garage and the showcase (before a race lights its course), and the showcase's thrown props, which stand on the fleet's disc other sandbox scenes share. */
  private leaveScene(next: SceneId): void {
    if ((this.showLab && next !== "lab") || ((this.showGarage || this.showShowcase) && next !== "garage" && next !== "showcase")) this.stage.look(null);
    if (this.showShowcase && next !== "showcase") this.leaveShowcase();
  }

  /** The showcase's thrown props and its far block's facades go, and the view is the sandbox's own again. */
  private leaveShowcase(): void {
    this.ragdolls.clearScene();
    this.showcase?.leave();
    if (this.sandboxView === null) return;
    this.quality.view.author(this.sandboxView.far, this.sandboxView.density);
    this.sandboxView = null;
  }

  /** `menu`: the player picked the scene (bar, key): Survival opens its course menu first. A `#` (`engine-share.ts`) starts the run at once, as every other scene starts. */
  protected applyScene(next: SceneId, menu = false): void {
    if (this.net.client) return;
    this.endMinigames();
    // A new scene is a new place: the free eye, left where the last one was, would hang in the new one's walls or sky.
    this.view.leaveFree();
    // A scene with its own field borrows `carCount`; every sandbox scene gets the user's field (`sandboxCars`) back, whichever scene it comes from.
    if (!OWN_FIELD_SCENES[next]) this.ensureCars(this.sandboxField());
    if (this.race.active && next !== this.sceneId) this.setRace(false);
    this.leaveScene(next);
    if (this.derbyMode !== (next === "derby")) this.setDerby(next === "derby");
    if (next === "range" || next === "stack" || next === "lab" || next === "garage" || next === "showcase") {
      this.ensureCars(next === "range" || next === "garage" || next === "showcase" ? 1 : next === "lab" ? this.lab.types.length : this.stack.config.cars);
    }
    // The garage holds the player's car alone: the fleet's others are freed, not parked off the set where a camera could still go.
    if (next === "garage") this.dropCars(1);
    if (next === "race" || next === "survival") this.setRace(true, next === "survival", false, next === "survival" && menu && !this.net.inRoom);
    else if (next === "openworld") this.enterOpenWorld();
    else this.sceneId = next;
    // The smaller, tighter modes (the Range with its Mini games, the derby) default to the far chase: more of the place in view. A view the player picked stays.
    if (!this.seat.viewPicked) this.seat.view = next === "range" || next === "derby" ? "far" : "third";
    this.followSceneTypes();
    this.tryUnlockAudio();
    this.randomizeAndReset();
    // Frame only on entering: re-parks and loop hops keep the user's view and the orbit running. The camera
    // starts 1.2 s of orbit short of the front-right ram so the first synced shot comes from its side.
    if (next === "pistons") this.view.frameReset(true, this.live(), pistonBearing(2) - PISTON_ORBIT_RATE * 1.2);
    if (next === "doors") this.view.frameReset(true, this.live());
    if (next === "stack") this.frameStack();
    if (next === "lab") {
      this.stage.look(LAB_LIGHT);
      this.frameLab();
    } else this.view.setLens(null);
    if (next === "garage") {
      this.stage.look(LAB_LIGHT);
      this.view.frameReset(true, this.live(), GARAGE.angle, GARAGE.shot);
      // The panel opens on the car: the can paints the car until Driver is picked.
      if (this.garage) this.garage.editing = "car";
    } else this.garage?.forget();
    if (next === "showcase") {
      this.stage.look(SHOWCASE_LIGHT);
      this.frameShowcase();
      this.sandboxView ??= { far: this.quality.view.far, density: this.quality.view.density };
      this.quality.view.author(SHOWCASE_VIEW.far, SHOWCASE_VIEW.fog);
    }
    this.emitHud();
  }

  /** The open world is the director's lobby free roam on the city's course: no session, countdown or hunters. The lobby opens on its own course first, as a room's host's does, then moves to the city's. */
  private enterOpenWorld(): void {
    this.setRace(true, false, true);
    this.race.showLobby(OPENWORLD_ID);
    this.sceneId = "openworld";
  }

  toggleCompactor(): void {
    this.setScene("press");
  }

  togglePistons(): void {
    this.setScene("pistons");
  }

  toggleDoors(): void {
    this.setScene("doors");
  }

  toggleRange(): void {
    this.setScene("range");
  }

  toggleLab(): void {
    this.setScene("lab");
  }

  toggleGarage(): void {
    this.setScene("garage");
  }

  /** The showcase has no button or key; a link (`#scene=showcase`) or a probe opens it. */
  toggleShowcase(): void {
    this.setScene("showcase");
  }

  toggleOpenWorld(): void {
    this.setScene("openworld");
  }

  setLabPreset(id: LabPresetId): void {
    if (!this.showLab || this.lab.preset === id) return;
    this.lab.load(id);
    this.ensureCars(this.lab.types.length);
    this.retypeCars();
    this.randomizeAndReset();
    this.frameLab();
    this.emitHud();
  }

  protected readonly labLook = new THREE.Vector3();
  protected labUpright = false;

  /**
   * The Lab's shot (`LAB_SHOT`): from the side of the throw, fitted to the screen's shape and width, from where the layout puts
   * its thrower and its items (never from where a throw has since left them: a screen turned mid-flight gets the same shot).
   */
  protected frameLab(): void {
    const first = heldPose(this.lab.layout[0]!);
    const from = _v.set(first.x, first.y, first.z);
    const upright = this.camera.aspect < 1;
    this.labUpright = upright;
    const shot = upright ? LAB_SHOT.upright : LAB_SHOT.wide;
    const short = !upright && this.canvas.clientHeight <= LAB_SHOT.wide.shortPx;
    const look = this.labLook;
    const { bearing, radius } = planLabShot(from, this.lab.focus, this.lab.layout.map(heldPose), shot, this.camera.aspect, short, look);
    this.view.setLens(shot.fov);
    this.view.frameReset(true, this.live(), bearing, { lookX: look.x, lookY: look.y, lookZ: look.z, radius, pitch: shot.pitch });
  }

  /**
   * A flick let go (`LabFlick`, or the `?bench=lab` page's throws): the thing leaves at `velocity`, and the crash starts over so
   * the slow-mo catches its hit. The view stays where the player has it: the Lab's shot is the side of the throw, and the crash
   * cam's cuts, a thrown driver's ride-along and the impact's re-aim (`ChaseCamera.kick`) all run only while the view is not
   * `userFramed`, each carrying the camera round behind the car to follow the hit.
   */
  flickLab(thing: number, velocity: THREE.Vector3): void {
    this.restartCrash();
    this.view.userFramed = true;
    this.lab.launch(thing, velocity);
    this.tryUnlockAudio();
    this.emitHud();
  }

  toggleCorkscrew(): void {
    this.setScene("corkscrew");
  }

  toggleSurvival(): void {
    this.setScene("survival");
  }

  toggleStack(): void {
    this.setScene("stack");
  }

  toggleDerby(): void {
    this.setScene("derby");
  }

  toggleRace(): void {
    this.setScene("race");
  }

  /** HUD → race. The HUD never touches race state itself. A netplay client only views: the host runs the race. */
  raceCommand(cmd: RaceCommand): void {
    if (this.reelCommand(cmd)) {
      this.emitHud();
      return;
    }
    if (this.net.client && !CLIENT_RACE_COMMANDS.has(cmd.type)) return;
    if (cmd.type === "weather") this.setWeather(cmd.weather);
    else this.race.command(cmd);
    this.emitHud();
  }

  abstract setWeather(choice: WeatherChoice): void;

  /** The results reel's commands (this browser only: true when handled); a command leaving the results stops the reel first. */
  protected abstract reelCommand(cmd: RaceCommand): boolean;
  /** Stop the results reel or a solo view now, giving the cars back as they were. */
  protected abstract stopReel(): void;

  /** In the open world a host's reset he may not make now (he climbs, is in custody, or rides as a passenger) does nothing: his own car may have another player at its wheel. */
  protected requestRespawn(): void {
    if (this.onFoot.resetsToCar) this.onFoot.resetIntoCar();
    else if (!this.showOpenWorld || this.net.client) this.respawnAtSpawn();
  }

  /** The race's reset, or in a lobby (the open world's too) his car back at its spawn; a client asks the host. */
  protected respawnAtSpawn(): void {
    if (this.net.client) {
      this.onFoot.resetSent();
      this.net.requestRespawn();
    } else this.race.requestRespawn();
  }

  protected requestHoldReset(): void {
    if (this.onFoot.resetsToCar) this.onFoot.resetIntoCar();
    else if (this.net.client) {
      this.onFoot.resetSent();
      this.net.requestHoldReset();
    } else if (!this.showOpenWorld) this.race.holdReset();
  }

  protected setRace(on: boolean, survival = false, lobby = false, menu = false): void {
    if (on === this.race.active) return;
    if (on) {
      if (this.derbyMode) this.setDerby(false);
      // A room hosted from a solo scene reaches its lobby here, not through `applyScene`: what that scene leaves behind goes first (the showcase's view and facades).
      this.leaveScene(survival ? "survival" : "race");
      this.sceneId = survival ? "survival" : "race";
      this.barrier.group.visible = false;
      this.ramps.group.visible = false;
      scatterRampBalls(this.balls, false, this.sceneRng(1));
      this.press.group.visible = false;
      this.pistonBank.group.visible = false;
      this.doorRam.group.visible = false;
      this.corkscrew.group.visible = false;
      if (this.clock.userTimeScale == null) {
        this.clock.timeScale = 1;
        this.clock.targetScale = 1;
      }
    }
    for (const o of this.studio) o.visible = !on;
    for (const p of this.poles) p.group.visible = !on;
    if (on) {
      // The seats first: a Survival run starts at `enter`, with whoever is seated.
      this.race.setSeats(this.netSeats);
      this.race.enter(survival, lobby, menu);
    } else {
      this.stopReel();
      this.sceneId = "fleet";
      this.race.exit();
      this.ensureCars(this.sandboxField());
    }
  }

  /** One stream of the run's seeded picks per `salt`: the fleet's spots and its balls draw apart, the same every time for a seed. */
  private sceneRng(salt: number): () => number {
    return mulberry32(this.sceneSeed + salt);
  }

  protected randomizeAndReset(): void {
    // A new run rolls a new seed (24 bits: up to six hex digits in the share URL) unless a pasted URL pinned one.
    this.sceneSeed = this.pinnedSeed ?? Math.floor(Math.random() * 0x1000000);
    // Under the fade's black or not, every transition, loop and reset empties the last scene here, before the scene spawns its cars.
    this.clearScene();
    this.restartCity();
    this.compactFxAt = 0;
    // Built on first entry, not at boot: its programs link with this switch (`queueWarm`), never in the boot warm-up.
    if (this.showRange && !this.rangeArt) {
      this.rangeArt = makeRangeArt();
      this.scene.add(this.rangeArt);
      this.queueWarm();
    }
    if (this.rangeArt) this.minigames.dressRangeArt(this.rangeArt, this.showRange);
    this.minigames.showArt(this.showRange);
    if (this.showLab && !this.labArt) {
      this.labArt = new LabArt();
      this.labFlick = new LabFlick(this.camera, () => this.canvas.getBoundingClientRect(), this.lab, (thing, velocity) => this.flickLab(thing, velocity));
      this.scene.add(this.labArt.group);
      this.queueWarm();
    }
    if (this.labArt) this.labArt.group.visible = this.showLab;
    if (this.showGarage && !this.garage) {
      this.garage = new Garage(this.camera, () => this.canvas.getBoundingClientRect(), () => this.cars[0], this.looks, () => this.emitHud());
      this.scene.add(this.garage.art.group);
      this.queueWarm();
    }
    if (this.garage) this.garage.art.group.visible = this.showGarage;
    if (this.showShowcase && !this.showcase) {
      this.showcase = new Showcase(this.camera, () => this.canvas.getBoundingClientRect(), this.ragdolls);
      this.scene.add(this.showcase.art.group);
      for (let slot = 0; slot < this.showcase.art.carSlots; slot++) this.showcase.cars.push(this.showcaseCar(this.showcase.art, slot));
      this.queueWarm();
    }
    if (this.showcase) {
      this.showcase.art.group.visible = this.showShowcase;
      for (const car of this.showcase.cars) car.group.visible = this.showShowcase;
    }
    // In the Lab a press on a car picks it for a flick, in the garage it sprays it (can on), in the showcase it knocks a figure over; elsewhere every press is the camera's.
    this.view.take = this.showLab ? this.labFlick : this.showGarage ? this.garage : this.showShowcase ? this.showcase : null;
    if (this.race.active) {
      this.race.reset();
      this.finishResetCommon();
      return;
    }
    setGround(this.showCorkscrew ? this.corkscrew : this.showLab ? this.lab.ground : this.derbyMode ? this.derbyGround : this.showRange ? (this.minigames.groundInPlay ?? RANGE_GROUND) : this.rigScene || this.showGarage ? null : this.showRamps ? this.ramps : DISC_GROUND);
    armSolids(this.showLab ? this.lab.prisms : this.rigs);
    this.stage.ground.scale.setScalar(this.showCorkscrew ? 3 : 1);
    for (const o of this.studio) o.visible = !this.showLab && !this.showGarage && !this.derbyMode && this.minigameMode === null;
    // A rig owns its car (the press and rams move it, the corkscrew's spawn speed coasts it): a reset hands it back from the driver, whose pedals would unpark it and brake the run.
    if (this.rigScene && !this.showStack && this.seat.mode === "drive") {
      this.seat.esc();
      this.emitHud();
    }
    if (this.showCompactor) {
      this.parkCompactor();
      this.finishResetCommon();
      return;
    }
    if (this.showPistons) {
      this.parkPistons();
      this.finishResetCommon();
      return;
    }
    if (this.showDoors) {
      this.parkDoors();
      this.finishResetCommon();
      return;
    }
    if (this.showCorkscrew) {
      this.parkCorkscrew();
      this.finishResetCommon();
      return;
    }
    if (this.showStack) {
      this.parkStack();
      this.finishResetCommon();
      return;
    }
    this.press.group.visible = false;
    this.pistonBank.group.visible = false;
    this.doorRam.group.visible = false;
    this.corkscrew.group.visible = false;
    if (this.derbyMode) this.spawnDerby();
    else if (this.showRange) this.spawnRange();
    else if (this.showLab) this.spawnLab();
    else if (this.showGarage) this.spawnGarage();
    else if (this.showShowcase) this.spawnShowcase();
    else this.spawnFleet();
    this.barrierHits.fill(false);
    this.barrier.group.visible = this.barrierUp;
    // With the ramps up the slab lies end-on to the lead car, so the jump runs along its line (owner's sketch).
    if (this.barrierUp || this.rampsUp) this.barrier.orient(this.carA.group.position, this.rampsUp);
    this.ramps.group.visible = this.rampsUp;
    this.ramps.place(this.barrier.yaw, this.barrierUp ? this.barrier : null);
    scatterRampBalls(this.balls, this.ballsUp, this.sceneRng(1));
    for (const p of this.poles) p.group.visible = !this.derbyMode && !this.showRange && !this.showLab && !this.showGarage && !this.showShowcase;
    this.finishResetCommon();
  }

  private spawnFleet(): void {
    const cars = this.live();
    const slots = layoutFleet(cars.length, this.speedMin, this.speedMax, this.sceneRng(0), this.rampsUp);
    for (let i = 0; i < cars.length; i++) {
      const slot = slots[i]!;
      const car = cars[i]!;
      car.group.visible = true;
      car.spawn(slot.x, slot.z, slot.speed);
      this.dressCar(car);
    }
    this.parkExtras();
  }

  private parkExtras(): void {
    for (let i = this.carCount; i < this.cars.length; i++) {
      const extra = this.cars[i]!;
      extra.group.visible = false;
      extra.group.position.set(80 + i * 6, 0, 80);
      extra.velocity.set(0, 0, 0);
    }
  }

  private spawnLab(): void {
    if (this.labArt) this.lab.tumble = this.labArt.show(this.lab.preset ?? LAB_PRESET.cards);
    const cars = this.live();
    this.lab.placeCars(cars);
    for (const car of cars) {
      car.group.visible = true;
      this.dressCar(car);
    }
    this.parkExtras();
  }

  /** Car A on the range's run-up at speed, aimed down +x at the barrier on the origin (the wall, balls and ramps are the scene's: `SCENE_PROPS`). A minigame parks it at its station's start instead. */
  private spawnRange(): void {
    const car = this.carA;
    car.group.visible = true;
    if (this.minigameMode !== null) {
      this.parkAtMinigameStart(car);
      return;
    }
    car.spawnFacing(-RANGE.run, 0, Math.PI / 2, RANGE.kph / KPH_PER_MS);
    this.dressCar(car);
  }

  private spawnGarage(): void {
    const car = this.carA;
    car.group.visible = true;
    car.spawnFacing(0, 0, 0, 0);
    this.dressCar(car);
    this.garage!.art.stand(ownLook(this.looks.mine.person), this.looks.mine.personSpray);
    this.parkExtras();
  }

  /** The field's car sits out of sight: the set's cars stand posed as built (`showcaseCar`), and every figure stands on his mark again. */
  private spawnShowcase(): void {
    const car = this.carA;
    car.group.visible = false;
    car.spawnFacing(SHOWCASE_CAR.x, SHOWCASE_CAR.z, 0, 0);
    this.showcase!.reset();
  }

  /** The showcase's car `slot` (`ShowcaseArt.carOf`), dressed and posed once as the podium stands its cars: outside the field, so drawn (`drawnCars`) but never stepped; a fleet paint, never the player's own. */
  private showcaseCar(art: ShowcaseArt, slot: number): DeformableCar {
    const { style, pose, column } = art.carOf(slot, _v);
    const car = this.buildCar(column + 1, { cls: STYLE_CLASS[style], style });
    car.spawnFacing(_v.x, _v.z, SHOWCASE_CAR_YAW, 0);
    this.dressCar(car);
    car.followHubs(false);
    car.showPose(pose);
    car.updateSkin();
    car.group.visible = true;
    car.group.updateMatrixWorld(true);
    return car;
  }

  /** The free eye on the front row, entering the scene (`FreeCam` starts from the camera's pose). */
  private frameShowcase(): void {
    this.camera.position.set(SHOWCASE_EYE.x, SHOWCASE_EYE.y, SHOWCASE_EYE.z);
    this.camera.lookAt(SHOWCASE_EYE.lookX, SHOWCASE_EYE.lookY, SHOWCASE_EYE.lookZ);
    this.view.enterFree();
    this.eyeStop.reset();
    this.showcaseCam = null;
  }

  /** The showcase's free eye at a link's `cam=` pose: the camera moves and the free view takes it up from there. */
  protected placeShowcaseEye(cam: readonly number[]): void {
    const { eye, look } = eyeOf(cam);
    this.camera.position.set(...eye);
    this.camera.lookAt(...look);
    this.view.free.begun = false;
    this.eyeStop.reset();
    this.showcaseCam = cam;
  }

  private spawnDerby(): void {
    // Network peers' cars join when a match begins (one seated mid-match waits for this): the field grows to hold them.
    let need = this.carCount;
    for (const i of this.netSeats.keys()) need = Math.max(need, i + 1);
    if (need > this.carCount) this.ensureCars(need);
    this.derbySeated = new Set(this.netSeats.keys());
    this.derbyRound++;
    const cars = this.live();
    const slots = layoutDerby(cars.length, DERBY_RADIUS, this.sceneRng(0), DERBY_FREE_PROPS);
    this.derby.begin(
      cars.map((c, i) => ({ id: i, name: this.netSeats.get(i) ?? c.paint.name })),
      { radius: DERBY_RADIUS },
    );
    this.winnerSpot.off();
    for (let i = 0; i < cars.length; i++) {
      const slot = slots[i]!;
      const car = cars[i]!;
      car.group.visible = true;
      car.spawnFacing(slot.x, slot.z, slot.yaw, 0);
      this.dressCar(car);
    }
    this.parkExtras();
    this.arena.visible = true;
    for (const p of this.poles) p.group.visible = false;
  }

  private parkSolo(): DeformableCar {
    this.ensureCars(Math.max(this.carCount, 1));
    const parked = this.carA;
    parked.group.visible = true;
    parked.yaw = 0;
    parked.pitch = 0;
    parked.roll = 0;
    parked.group.position.set(0, 0, 0);
    parked.group.rotation.set(0, 0, 0, "YXZ");
    parked.group.quaternion.identity();
    parked.velocity.set(0, 0, 0);
    parked.angular.set(0, 0, 0);
    parked.crashed = false;
    parked.speed = 0;
    parked.spawnSpeed = 0;
    parked.parked = true;
    parked.refreshBasis();
    this.dressCar(parked);
    parked.deform.bindKinematic(parked.group, parked.velocity, parked.angular);

    for (let i = 1; i < this.cars.length; i++) {
      const extra = this.cars[i]!;
      extra.group.visible = false;
      extra.group.position.set(48 + i * 4, 0, 48);
      extra.velocity.set(0, 0, 0);
    }

    this.barrier.group.visible = false;
    this.ramps.group.visible = false;
    this.barrierHits.fill(false);
    for (const b of this.balls) b.mesh.visible = false;
    // The corkscrew's run passes through two of the lamp posts' spots.
    for (const p of this.poles) p.group.visible = !this.showCorkscrew;
    this.press.group.visible = false;
    this.pistonBank.group.visible = false;
    this.doorRam.group.visible = false;
    this.corkscrew.group.visible = false;
    return parked;
  }

  private parkCompactor(): void {
    const parked = this.parkSolo();
    this.compactor.attach(parked);
    this.press.group.visible = true;
    this.press.sync(this.compactor.face);
  }

  private parkPistons(): void {
    const parked = this.parkSolo();
    this.pistonFired = false;
    this.pistonFxAt = 0;
    this.pistons.attach(parked);
    this.pistonBank.group.visible = true;
    this.pistonBank.sync(this.pistons, this.pistonSelected, this.pistonAll);
  }

  private parkDoors(): void {
    const parked = this.parkSolo();
    this.doorRig.attach(parked);
    this.doorShot = null;
    this.doorFx = false;
    this.doorRam.group.visible = true;
    this.doorRam.sync(this.doorRig);
  }

  /** One car lined up 6 m short of the corkscrew's mouth at a spawn-slider speed: the speed decides the stunt. */
  private parkCorkscrew(): void {
    const car = this.parkSolo();
    car.spawnFacing(0, CORKSCREW.mouthZ - 6, 0, layoutFleet(1, this.speedMin, this.speedMax, this.sceneRng(0))[0]!.speed);
    this.dressCar(car);
    this.corkFlight = "ground";
    this.corkscrew.group.visible = true;
  }

  /** The base car alone at the origin; the rest wait upright out of the way, each to fall in turn (`stepStack`). */
  private parkStack(): void {
    this.parkSolo();
    this.stack.restart();
    for (let i = 1; i < this.carCount; i++) this.cars[i]!.spawnFacing(48 + i * 4, 48, 0, 0);
  }

  /** Height the stack's orbit looks at, eased: the middle of the tallest car's roof (the rest of the pile follows a topple down). */
  private stackEye = 0;
  private stackPortrait = false;

  /** The stack's opening shot: far enough back for the finished tower (`stackShot`), further on a portrait screen, looking at the base car. */
  protected frameStack(): void {
    const shot = stackShot(this.stack.config.cars);
    this.stackPortrait = this.camera.aspect < 1;
    if (this.stackPortrait) shot.radius = Math.min(32, shot.radius * 1.3);
    this.stackEye = shot.lookY;
    this.view.frameReset(true, this.live(), undefined, shot);
  }

  /** Height the stack's orbit looks at this frame; a screen that turned portrait (or back) before the user touched the view is framed again. */
  protected stackLookY(wallDt: number): number {
    if (this.camera.aspect < 1 !== this.stackPortrait && !this.view.userFramed) this.frameStack();
    let top = 0;
    const cars = this.live();
    for (let i = 0; i < cars.length; i++) top = Math.max(top, cars[i]!.group.position.y);
    this.stackEye += ((top + 1.3) / 2 - this.stackEye) * (1 - Math.exp(-3 * wallDt));
    return this.stackEye;
  }

  protected restartCrash(): void {
    this.clock.phase = "approach";
    if (this.clock.userTimeScale != null) {
      this.clock.timeScale = this.clock.userTimeScale;
      this.clock.targetScale = this.clock.userTimeScale;
    } else {
      this.clock.timeScale = 1;
      this.clock.targetScale = 1;
    }
    this.clock.wallSinceImpact = 0;
    this.clock.hold = SLOMO_HOLD;
    this.clock.slomoAt = this.minigameMode === MINIGAME_MODE.longJump ? SLOMO_HELD : 0;
    this.clock.preImpactBy = NaN;
    this.impactKph = null;
    this.fxPoofed = false;
    // An attempt's slices are its own: a long jump run after a thrown one took half a frame's step first (the slice time owed and the
    // floor learned in the throw's slow-mo), and the same run's crash came on other slices than when run first.
    this.pace.reset();
  }

  private finishResetCommon(): void {
    this.restartCrash();
    this.audio.releaseVoices();
    this.elapsedWall = 0;
    this.elapsedSim = 0;
    this.pairAt.fill(-Infinity);
    this.impactLightLife = 0;
    this.impactLight.intensity = 0;

    this.view.rim = this.derbyMode ? DERBY_RADIUS : Infinity;
    // The pistons, the doors, the stack, the Lab, the garage and the showcase frame on entering only (`applyScene`): their resets keep the user's view.
    if (!this.showPistons && !this.showDoors && !this.showStack && !this.showLab && !this.showGarage && !this.showShowcase) this.view.frameReset(this.showCompactor, this.live());
    this.smokeLeft.fill(0);
    this.deadSmokeAcc.length = 0;
    this.vaporAt.length = 0;
    this.sparkAt = -10;
    this.barrier.reset();
    this.trace.setupCopied = false;
    this.trace.snapshotInitial(this.traceSetup(), this.live());
    if (this.captureTrace) this.beginTrace();
    else this.trace.clear();
  }

  /** Derby hit credit: how hard each car drove into the other along the contact normal. */
  protected readonly derbyHit = (a: number, b: number, hit: ContactHit): void => {
    const ca = this.world.cars[a]!;
    const cb = this.world.cars[b]!;
    const n = hit.normal;
    this.derby.noteHit(a, b, -(ca.velocity.x * n.x + ca.velocity.z * n.z), cb.velocity.x * n.x + cb.velocity.z * n.z, hit.impulse);
  };

  /** Each car pair's last contact (sim s): a fleet contact is a crash of its own only as the recorder counts one (`countsAsImpact`). */
  private readonly pairAt = new Float64Array(MAX_CARS * MAX_CARS).fill(-Infinity);

  /** Notes the pair's contact and says whether it is a crash of its own (`countsAsImpact`). */
  protected crashCounts(a: number, b: number, hit: ContactHit): boolean {
    const k = a * MAX_CARS + b;
    const counts = countsAsImpact(this.elapsedSim - this.pairAt[k]!, hit.impulse);
    this.pairAt[k] = this.elapsedSim;
    return counts;
  }

  /** A fleet pair's contact: a crash after the run's first is a later one. */
  protected fleetHit(a: number, b: number, hit: ContactHit): void {
    if (this.crashCounts(a, b, hit) && this.autoSlomo && struck(this.clock)) this.laterCrash(hit.contact, hit.normal);
  }

  /** A crash after the first drops the slow-mo again, or holds it on (`laterImpact`), and takes its own crash cam cut. */
  protected laterCrash(contact: THREE.Vector3, normal: THREE.Vector3): void {
    laterImpact(this.clock, SLOMO_HOLD);
    this.cine.recutCrashCam(contact, normal, this.crashSight(), this.clock.hold - this.clock.wallSinceImpact);
  }

  /** A derby car's footprint against the arena's prisms: the wall, the containers, the rails, the pads and the tyre berms (`derbyGround.contact`); the rises are the ground itself. */
  protected readonly derbyCollide = (car: DeformableCar, i: number, h: number): void => this.derbyGround.contact(car, i, this.derbyHits, h);

  private readonly derbyHits: PropHits = {
    knock: () => {},
    fx: (at, n, closing) => {
      this.debris.burst(at, n, Math.min(48, 10 + closing) * this.fxDensity, this.paintNear(at));
      this.sparks.poof(at, n, Math.min(28, 6 + closing * 0.5) * this.fxDensity, Math.min(28, 6 + closing * 0.5));
    },
    wall: (index, i, closing, x, z) => {
      this.noteHit(i, closing);
      if (this.showLastTen) this.race.recorder.wallHit(i, closing, x, z);
      if (this.audioOn) this.heardSolid(i, closing, x, z, derbyBoxMat(index));
    },
  };

  protected readonly raceCollide = (car: DeformableCar, i: number, h: number): void => this.race.collide(car, i, h);

  /** Reused: `strongest.offer` copies the vectors out. */
  private readonly wallHit: ContactHit = { impulse: 0, contact: new THREE.Vector3(), normal: new THREE.Vector3() };

  private offerWall(i: number, closing: number, x: number, z: number, nx: number, nz: number, mat: SoundMat = "concrete"): void {
    this.noteHit(i, closing);
    this.heardSolid(i, closing, x, z, mat);
    this.wallHit.impulse = Math.max(closing, 0.5);
    this.wallHit.contact.set(x, this.world.cars[i]!.group.position.y, z);
    this.wallHit.wall = true;
    this.wallHit.normal.set(nx, 0, nz);
    this.world.strongest.offer(this.wallHit);
  }

  /** A solid of `mat` hit car `i` at (x, z): audio hears it. */
  private heardSolid(i: number, closing: number, x: number, z: number, mat: SoundMat): void {
    const car = this.world.cars[i];
    if (this.audioOn && car) this.audioFeed.wall(car, closing, x, car.group.position.y, z, mat);
  }

  private readonly rampHits: PropHits = {
    knock: () => {},
    fx: () => {},
    wall: (_index, i, closing, x, z, nx, nz) => this.offerWall(i, closing, x, z, nx, nz, STEEL),
  };

  protected readonly rampCollide = (car: DeformableCar, _i: number, h: number): void => {
    this.ramps.sync();
    sideContact(car, this.ramps, this.rampHits, h);
  };

  /** Car `i` against the fleet's rigs: the ramps' sides while they are up, and the lamp posts and ramp balls (prisms of `rigs`, met by the one prop rule). */
  protected readonly rigCollide = (car: DeformableCar, i: number, h: number): void => {
    if (this.rampsUp) this.rampCollide(car, i, h);
    propContact(car, i, this.rigs, this.rigKnocked, this.rigHits, h);
  };

  /** What the fleet's rig prisms do when a car meets them: a lamp post folds over, a ramp ball shatters from `BALL_BREAK_CLOSING` m/s, any hit has its sparks and debris. */
  private readonly rigHits: PropHits = {
    knock: (index, _car, vx, _vy, vz) => foldPole(this.poles[index - RIG_POLE_FIRST]!, vx, vz),
    fx: (at, n, closing) => {
      this.debris.burst(at, n, Math.min(48, 10 + closing) * this.fxDensity, this.paintNear(at));
      this.sparks.poof(at, n, Math.min(28, 6 + closing * 0.5) * this.fxDensity, Math.min(28, 6 + closing * 0.5));
    },
    wall: (index, carIndex, closing, x, z, nx, nz) => {
      this.offerWall(carIndex, closing, x, z, nx, nz, index >= RIG_BALL_FIRST ? "plastic" : index >= RIG_POLE_FIRST ? STEEL : "concrete");
      if (index < RIG_BALL_FIRST || !shatterBall(this.balls[index - RIG_BALL_FIRST]!, this.world.cars[carIndex]!, closing)) return;
      this.trace.ballHits.push({ t: this.elapsedWall, ball: index - RIG_BALL_FIRST, closing, broken: true });
    },
  };

  protected syncRigs(): void {
    this.rigs.syncSlab(this.barrierUp ? this.barrier : null);
    this.rigs.syncPoles(this.poles, this.rigKnocked);
    this.rigs.syncBalls(this.balls, this.ballsUp);
    // Outside the press its plates are out of play; `stepCompactor` places them while the press runs.
    if (!this.showCompactor) this.rigs.syncPlates(NaN, 0);
  }

  protected readonly corkCollide = (car: DeformableCar): void => this.corkscrew.contact(car);

  protected stepDerby(dt: number): void {
    if (!this.derbyMode) return;
    const cars = this.live();
    // A netplay client shows the host's match (applyNetDerby) and never steps its own.
    const status = this.net.client ? "running" : this.derby.step(dt, this.derbyFlags(cars));
    const winId = this.derby.winnerId;
    const champ = winId == null ? undefined : cars[winId];
    if (champ) this.winnerSpot.follow(champ.group.position.x, champ.group.position.z);
    else this.winnerSpot.off();
    if (status === "loop" && this.looping) this.randomizeAndReset();
  }

  /** A takedown's boost for attacker `id`: the seat's meter when the player drives that car, else the derby AI's. */
  protected takedownBoost(id: number): void {
    if (id === this.seat.carIndex && this.seat.mode === "drive") this.seat.addBoost(BOOST.takedown);
    else this.derby.brain.addBoost(id, BOOST.takedown);
  }

  private readonly derbyFlagPool: DerbyCarFlag[] = [];
  private derbyFlags(cars: readonly DeformableCar[]): readonly DerbyCarFlag[] {
    const flags = this.derbyFlagPool;
    while (flags.length < cars.length) flags.push({ id: flags.length, name: "", alive: true, x: 0, z: 0 });
    flags.length = cars.length;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i]!;
      const f = flags[i]!;
      f.name = c.paint.name;
      f.alive = carRuns(c);
      f.x = c.group.position.x;
      f.z = c.group.position.z;
    }
    return flags;
  }

  /** Fleet disc, once per frame after physics: `edgeAction` vaporizes a car whose lowest point has gone off the rim, or respawns the driven one (also on a netplay client's mirrored flags). */
  protected stepEdge(): void {
    if (activeGround() !== DISC_GROUND && activeGround() !== this.ramps) return;
    const cars = this.live();
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i]!;
      if (this.net.client) continue;
      // Driven here or by a network peer: either comes back after vaporizing.
      const driven = (i === this.seat.carIndex && this.seat.mode === "drive") || this.net.remoteCar(i);
      const act = edgeAction(carFellOffRim(car), car.vaporized, driven, this.elapsedWall - (this.vaporAt[i] ?? 0));
      if (act === "vaporize") this.setVaporized(i, true);
      else if (act === "respawn") this.respawnOnDisc(i);
    }
    // No hit ever ends the run once every car has driven off the rim: the loop's own reset (`updatePhase`) waits on a crash. The showcase parks its car off the rim, out of sight: that is no run to end, and a reset would stand the knocked figures up before they walk home.
    if (this.looping && !this.net.client && !this.showLab && !this.showGarage && !this.showShowcase && fleetEmptied(cars, this.vaporAt, this.elapsedWall)) this.randomizeAndReset();
  }

  /** Car `i` bursts into smoke and leaves the sim (`on`): hidden, repaired and frozen where it vanished; `off` puts it back as it stands. A netplay client mirrors the host's flag through here. */
  setVaporized(i: number, on: boolean): void {
    const car = this.cars[i];
    if (!car || car.vaporized === on) return;
    if (on) {
      car.refreshBasis();
      const n = Math.max(8, (14 * this.fxDensity) | 0);
      for (const x of [-0.6, 0.6]) {
        for (const z of [-1.6, 0, 1.6]) this.smoke.vapour(car.group.localToWorld(_v.set(x, 0.6, z)), car.velocity, n);
      }
      car.resetVisual();
      car.vaporized = true;
      car.velocity.set(0, 0, 0);
      car.angular.set(0, 0, 0);
      this.vaporAt[i] = this.elapsedWall;
    } else {
      car.vaporized = false;
    }
    car.group.visible = !on && i < this.carCount;
    this.emitHud();
  }

  respawnOnDisc(i: number): void {
    const car = this.cars[i];
    if (!car) return;
    const others = this.live().filter((c) => c !== car && !c.vaporized).map((c) => c.group.position);
    const s = respawnSlot(car.group.position.x, car.group.position.z, others);
    car.spawnFacing(s.x, s.z, s.yaw, 0);
    car.group.visible = true;
    this.dressCar(car);
    this.emitHud();
  }
}
