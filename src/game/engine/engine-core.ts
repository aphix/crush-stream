import * as THREE from "three";
import { KonamiCode } from "./konami.ts";
import { generalizeFields } from "../kernel/scalar.ts";
import { loadStudioEnvGpu } from "./engine-renderer.ts";
import { glRendererOf, type GameRenderer } from "../present/game-renderer.ts";
import type { WebGpuBoot } from "../present/gpu-frame.ts";
import type { RendererKind } from "../kernel/renderer-kind.ts";
import { DeformableCar } from "../vehicle/car.ts";
import type { CarPaint } from "../vehicle/car-core.ts";
import { FLIPPED_UP_Y } from "../vehicle/constants.ts";
import { CRASH_SMOKE_S, DEAD_PUFF_S, SMOKE_PUFF_HZ } from "./constants.ts";
import { applyCarFinish, finishForTier } from "../vehicle/car-finish.ts";
import { WheelBatch } from "../vehicle/wheel-batch.ts";
import { COMPACTOR, CompactorRig } from "../scenes/compactor.ts";
import { StackRig } from "../scenes/stack-rig.ts";
import { PistonRig } from "../scenes/piston-rig.ts";
import { PistonBank } from "../present/engine-pistons.ts";
import { DoorRig, type RamShot } from "../scenes/door-rig.ts";
import { DoorRam } from "../present/engine-doors.ts";
import type { CityHud } from "../hud/city-view.ts";
import type { CityMap } from "./engine-openworld-map.ts";
import { INITIAL_HUD, type ChaseHud, type CityLook, type CrashHudState, type FootHud, type LookAtHud, type SpeechState } from "../hud/hud-store.ts";
import type { WeatherChoice } from "../world/openworld/weather.ts";
import { beginImpact, FUDGE_GAP, fudgeStrength, holdForThrow, pairEta, phaseClock, struck } from "../match/phase.ts";
import { IMPACT_MIN } from "../match/highlights.ts";
import { newWorld } from "./world-step.ts";
import { EjectionWatch } from "../vehicle/ejection.ts";
import type { DeformMode } from "../deform/deform-rig.ts";
import { MAX_CARS, slotType, type CarType } from "../scenes/fleet.ts";
import { fleetProp, OWN_FIELD_SCENES, type SceneId } from "../scenes/scene-id.ts";
import { MINIGAME_MODE, type MinigameMode } from "../scenes/minigame-constants.ts";
import { SceneFade } from "../present/scene-fade.ts";
import { ParkingScene } from "../present/parking-scene.ts";
import { drawnStyle, type CarStyleId } from "../vehicle/car-variants.ts";
import { armKill, assignClass, carClass, HANDLING, killClass, STYLE_CLASS, type VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { DRIVER_CARS, TIMES_OF_DAY, type DriverCar } from "../match/types.ts";
import { WorldStage, makeLamp } from "../present/engine-world.ts";
import { Cinematics } from "../present/engine-cine.ts";
import { CAR_HIT, type HitSource } from "../present/hit-foot.ts";
import { DaylightEnv, webglPrefilter } from "../present/daylight-env.ts";
import { loadHdrEnv, STUDIO_ENV_URL } from "../present/look-env.ts";
import { CarDetail } from "../present/car-detail.ts";
import { CarCover } from "../present/car-cover.ts";
import { addCars, withCars, type Occluder, type Sight } from "../present/spectate-cam.ts";
import { ChaseSolids, DERBY_OCCLUDERS, OccluderPool } from "../present/chase-solids.ts";
import { activeGround } from "../world/ground.ts";
import { BARRIER_HALF } from "../contact/sat.ts";
import type { AutoFx, DeviceClass } from "../present/auto-fx.ts";
import type { DetailGovernor } from "../present/detail-governor.ts";
import type { PlayerQuality } from "../present/player-quality.ts";
import { bornFloor, DebrisSystem, SparkSystem, GlassDotSystem, TireSmokeSystem } from "../present/engine-fx.ts";
import type { Fountains } from "./engine-fountains.ts";
import type { GameAudio, UiName } from "../present/game-audio.ts";
import { FIBREGLASS, type AudioFeed } from "./engine-audio-feed.ts";
import { FX_REACH, Witness } from "../present/witness.ts";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import type { OnFootDirector } from "./engine-onfoot.ts";
import type { CarRadios } from "./engine-openworld-radios.ts";
import type { TetherDirector } from "./engine-tether.ts";
import { ChaseCamera } from "../present/engine-camera.ts";
import { CompactorPress, JerseyBarrier, buildRampBalls, type LampPole, type PredictedHit, type RampBall } from "../scenes/engine-props.ts";
import type { FleetRamps } from "../scenes/fleet-ramps.ts";
import { RIG_BALL_FIRST, RIG_BALLS, RigSolids } from "../scenes/rig-solids.ts";
import type { Corkscrew } from "../scenes/corkscrew.ts";
import { TraceRecorder, type TraceClock, type TraceSetup } from "./engine-trace.ts";
import { FastTime, WATCHES_ABOVE } from "./fast-time.ts";
import { DerbyMatch } from "../match/derby.ts";
import { LampBatch, LampLights } from "../vehicle/lamp-lights.ts";
import { PartBatch } from "../vehicle/part-batch.ts";
import { SeatedDrivers } from "../present/seated-drivers.ts";
import { CoverBatch } from "../vehicle/cover-batch.ts";
import { DriverSeat } from "../vehicle/car-drive.ts";
import { GamepadInput, type Rumble } from "../vehicle/gamepad.ts";
import { impactRumble, landingRumble, SLIDE_EVERY, slideRumble } from "../present/rumble.ts";
import { DERBY_RADIUS, WinnerSpot } from "../scenes/derby-arena.ts";
import { DerbyGround } from "../scenes/derby-ground.ts";
import { groundMesh, LINE_LIFT } from "../scenes/ground-stack.ts";
import { RangeRun } from "../scenes/range.ts";
import { NetPlay } from "../net/net-play.ts";
import type { CrowdLink } from "../net/net-ports.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-course.ts";
import { RaceDirector } from "./engine-race.ts";
import { clearTransients } from "./scene-clear.ts";
import { Lab } from "./engine-lab.ts";
import { Minigames } from "./engine-minigame.ts";
import type { LabFlick } from "./lab-flick.ts";
import type { LabArt } from "../present/lab-art.ts";
import type { Garage } from "./garage.ts";
import type { Showcase } from "./showcase.ts";
import { PlayerLooks } from "./player-looks.ts";
import { lookColours, wearCarLook } from "../present/car-look.ts";
import { applyScratch, DENT_WORK, PaintScratches } from "../present/paint-scratch.ts";
import { copPaint, copSpray } from "../present/cop-livery.ts";
import { RivalLooks } from "../present/rival-look.ts";
import { rivalSeedOf } from "./rival-seed.ts";
import { NO_CAR_PICK } from "../match/look-data.ts";
import { FLOOR } from "../scenes/lab.ts";
import { detSin, detCos } from "../kernel/physics-core.js";

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _fxAt = new THREE.Vector3();
/** How far over the car's origin (m) a wall hit's sparks, debris and smoke start: the bumper's height, where they started while the contact was recorded 0.4 m over the ground. */
const WALL_FX_UP = 0.4;
/** How far (m) the crash's flash lights. */
export const IMPACT_LIGHT_REACH = 22;
/** How long (s) a hit's light lasts. */
export const IMPACT_LIGHT_S = 0.35;
/** A wreck whose origin is this far (m) over the road under its engine does not stand on the road (`puffEngine`): a car's bonnet is higher, a slope's rise from origin to engine lower. */
const OFF_ROAD_M = 0.5;
/** The masses a wreck's engine smoke rises from (`puffEngine`). */
const ENGINE_MASSES = ["engineL", "engineR"] as const;
/**
 * A thrown driver's shard cover (`onExit`), half extents (m) in his way out's frame: 1.4 m across, 0.6 m tall, 1.6 m
 * out of the pane (to the nose over the bonnet; past the door).
 */
const EXIT_COVER = new THREE.Vector3(0.7, 0.3, 0.8);

const PAINT_A: CarPaint = { body: 0xc5c8ce, accent: 0x9aa0a8, name: "Titanium" };
const PAINT_B: CarPaint = { body: 0x3d8a86, accent: 0x2a6360, name: "Petrol" };
const FLEET_PAINT: CarPaint[] = [
  PAINT_A,
  PAINT_B,
  { body: 0x8b4540, accent: 0x5c2e2b, name: "Oxide" },
  { body: 0x3d4d7a, accent: 0x2a3458, name: "Ink" },
  { body: 0x6b5a3e, accent: 0x4a3e2c, name: "Bronze" },
  { body: 0x4a5c4c, accent: 0x334038, name: "Moss" },
  { body: 0x8a704c, accent: 0x5c4a32, name: "Sand" },
  { body: 0x5a4a62, accent: 0x3c3344, name: "Slate" },
  { body: 0x7a7e86, accent: 0x4e5258, name: "Ash" },
  { body: 0x2f3a42, accent: 0x1c2428, name: "Coal" },
  { body: 0x9a8a6a, accent: 0x6a5e48, name: "Khaki" },
  { body: 0x4a6a72, accent: 0x324850, name: "Teal" },
];

/**
 * The engine's state (renderer, cars, rigs, FX systems, clock), the car roster and the queries and crash FX every
 * other engine layer shares. Layers stack `EngineCore` → `EngineWarm` → `EngineHud` → `EngineDerby` → `EngineMinigames` → `EngineScenes` →
 * `EngineRigs` → `EngineInput` → `CrashEngine` (one class split by context; `CrashEngine` is the only one anything else constructs).
 */
export abstract class EngineCore {
  /** Defined by `CrashEngine` (its host callbacks reach every layer). */
  protected abstract readonly net: NetPlay;
  /** What leads the player round the open world. */
  protected abstract readonly cityMap: CityMap;
  /** What this device is (`deviceClass`): how fine a spray bitmap it draws. */
  protected abstract readonly deviceClass: DeviceClass;
  protected abstract emitHud(): void;
  /** The page URL's `#` follows the HUD state (`EngineShare`). */
  protected abstract syncShareUrl(): void;
  protected abstract queueWarm(): void;
  /** Which rig is in charge of the camera this frame, for the trace (`CrashEngine.cameraRig`). */
  protected abstract cameraRig(): string;
  playing = true;
  looping = true;
  showRig = false;
  showParticles = false;
  showTrackDebug = false;
  /** The capture tool is on (`captureLastTen`): the open world and the derby are recorded as a race is. */
  showLastTen = INITIAL_HUD.showLastTen;
  protected lastTenPresses = 0;
  showThoughts = false;
  showSociety = false;
  /** Who the society panel and Q/E put first (`PEOPLE_STATS`), -1 for nobody. */
  peopleStat = INITIAL_HUD.peopleStat;
  /** The user's fleet props (HUD, hash). A scene never writes them; read the `…Up` getters for what is on screen. */
  showBarrier = false;
  showBalls = false;
  showRamps = false;
  get barrierUp(): boolean {
    const mode = this.minigameMode;
    return mode === null ? fleetProp(this.sceneId, "barrier", this.showBarrier) : mode === MINIGAME_MODE.longJump;
  }
  get ballsUp(): boolean {
    return fleetProp(this.sceneId, "balls", this.showBalls);
  }
  get rampsUp(): boolean {
    return fleetProp(this.sceneId, "ramps", this.showRamps);
  }
  /** The one scene in play; `derbyMode` and the three rig flags read it. The race director's `active` mirrors "race". */
  protected sceneId: SceneId = "fleet";
  /** The scene-switch transition (`engine-scenes.ts` drives it): the scene button reads its pending target for the HUD. */
  protected readonly sceneFade = new SceneFade<SceneId>();
  /** The same black for a player who is struck down by a cop: up till he sees again (`isBlind`). */
  protected readonly blackout = new SceneFade<true>();

  /** Whether this machine's player sees nothing: what black there is stays. */
  protected isBlind(): boolean {
    return false;
  }

  /** This run's random picks (the spawns of the seeded scenes) all derive from it; the share URL carries it. */
  protected sceneSeed = 0;
  /** A seed the next resets reuse instead of rolling one (a pasted URL's); `EngineShare` clears it once applied. */
  protected pinnedSeed: number | null = null;
  autoRotate = true;
  autoSlomo = true;
  audioOn = false;
  deformMode: DeformMode = "shape";
  captureTrace = false;
  get derbyMode(): boolean {
    return this.sceneId === "derby";
  }
  get showCompactor(): boolean {
    return this.sceneId === "press";
  }
  get showPistons(): boolean {
    return this.sceneId === "pistons";
  }
  get showDoors(): boolean {
    return this.sceneId === "doors";
  }
  /** The ejection range: car A into the jersey barrier, its driver over it into the sand field (`RANGE`). */
  get showRange(): boolean {
    return this.sceneId === "range";
  }
  /** The minigame in play: only inside the Range (any other scene leaves them: `endMinigame`). */
  protected get minigameMode(): MinigameMode | null {
    return this.showRange ? this.minigames.mode : null;
  }
  /** The followed car is shown from the seat's chase view (a race's, a minigame's), else the orbit. */
  protected get followsInChaseView(): boolean {
    return this.race.chase || this.minigameMode !== null;
  }
  get showCorkscrew(): boolean {
    return this.sceneId === "corkscrew";
  }
  /** Cars dropped one at a time onto a base car: the bottom roof crushes by the weight above it (`StackRig`). */
  get showStack(): boolean {
    return this.sceneId === "stack";
  }
  /** The Lab: toy cars, props and a pegboard on a giant workbench; the player flicks a thing at the others (`Lab`). */
  get showLab(): boolean {
    return this.sceneId === "lab";
  }
  /** The garage: the player's car and driver under a work light, recoloured and spray-painted from the HUD (`Garage`). */
  get showGarage(): boolean {
    return this.sceneId === "garage";
  }
  /** The showcase (by link only): every kind of person the game draws, standing in rows to survey (`Showcase`). */
  get showShowcase(): boolean {
    return this.sceneId === "showcase";
  }
  /** The open world: its course up in the race director's lobby free roam, solo (the scene) or in a room (every seat drives there). */
  get showOpenWorld(): boolean {
    return this.race.active && this.race.free && this.race.courseId === OPENWORLD_ID;
  }
  /** The look-at panel's text for what the eye is on (`CrashHudState.lookAt`); null while it rests on nothing. The open world's crowd answers it. */
  protected lookAtText(): LookAtHud | null {
    return null;
  }
  /** The open world's debug view of its people (`OpenWorldThoughts`); nothing in every other scene. */
  protected thoughtsHud(): Pick<CrashHudState, "heads" | "mind" | "society" | "people"> {
    return INITIAL_HUD;
  }
  /** The pursuit strip's numbers for the player's car in the open world (`CrashHudState.bust`); null while no patrol car chases it. */
  protected bustText(): ChaseHud | null {
    return null;
  }
  /** The radios of the open world's cars; null in any other scene, and with the sound or the music off: nobody hears them. */
  protected get carRadio(): CarRadios | null {
    return null;
  }
  /** The open world's game minute for the HUD; null where there is none. */
  protected gameMinuteText(): number | null {
    return null;
  }
  /** What the compass and the maps show of the open world; null in every other scene. */
  protected cityHud(): CityHud | null {
    return null;
  }
  /** How far the open world's voices are, for the HUD. */
  protected speechState(): SpeechState {
    return { phase: "none", megabytes: 0 };
  }

  /** The pirate radio's story for the HUD; null where nobody hears it. */
  protected onAirText(): FootHud["said"] {
    return null;
  }
  /** The Weather the menu shows as picked: this player's own, or for a guest in the open world the host's. */
  protected weatherShown(): WeatherChoice {
    return this.weather;
  }
  /** The open world's Auto camera is the view. */
  protected get autoCamOn(): boolean {
    return false;
  }
  /** The camera key's step through the open world's Auto camera, which sits last in the driven car's views: true when it took the press (Auto came on), else the seat's views step. */
  protected cycleAutoCamera(): boolean {
    return false;
  }
  /** The open world's camera goes off to what happens in town, or back to the view he had; false in every other scene. */
  toggleWatch(): boolean {
    return false;
  }
  /** Q/E (LB/RB) while the open world's Auto camera is up: the camera goes to the next (1) or the previous (-1) person, foot cop or driver and stays; true when it took the press. */
  protected cycleAutoSubject(_dir: 1 | -1): boolean {
    return false;
  }
  /** The open world's clock, and its light with it, skips to the next (1) or the previous (-1) game hour; true when it did (solo only: in a room nothing moves). */
  protected skipDay(_direction: 1 | -1): boolean {
    return false;
  }
  /** A reset puts the open world's city back to its seed's start (clock, people, cars); nothing elsewhere. */
  protected restartCity(): void {}
  /** The crowd's end of the crowd message (`NetGame.crowdLink`); null until the open world's crowd exists. */
  protected crowdLink(): CrowdLink | null {
    return null;
  }
  /** A staged scene: the press, the piston bank or the door ram moves the car; the corkscrew only times it; the stack's cars fall under the world step alone. */
  protected get rigScene(): boolean {
    return this.sceneId === "press" || this.sceneId === "pistons" || this.sceneId === "doors" || this.sceneId === "corkscrew" || this.sceneId === "stack";
  }

  protected canvas!: HTMLCanvasElement;
  /** A black full-screen div above the HUD (CrashLab's); its opacity is the transition's `black`. */
  protected veil!: HTMLElement;
  protected renderer!: GameRenderer;
  /** Set when the frame is drawn by WebGPU: the renderer is then three's WebGPU one and nothing may touch a GL context. */
  protected webgpu: WebGpuBoot | null = null;
  /** The player's Renderer: what draws, or once another is picked, what the page is about to build the engine again on. */
  protected rendererPick: RendererKind = INITIAL_HUD.renderer;
  /** Why WebGPU cannot be picked, null while nothing says it cannot. */
  protected webgpuRefused: string | null = null;
  /** `renderer` as the WebGL renderer, resolved once when the engine picks its renderer; null under WebGPU. */
  protected glOrNull: THREE.WebGLRenderer | null = null;
  /** The WebGL renderer, for what only it can do; those paths are never reached under WebGPU. */
  protected get glRenderer(): THREE.WebGLRenderer {
    if (this.glOrNull === null) throw new Error("a WebGL-only path ran under WebGPU");
    return this.glOrNull;
  }
  protected scene = new ParkingScene();
  protected camera!: THREE.PerspectiveCamera;
  protected cars: DeformableCar[] = [];
  /** Every drawn car's wear mask, drawn from its stroke list. */
  protected readonly paintScratches = new PaintScratches(DENT_WORK);
  private liveBuf: DeformableCar[] = [];
  protected carCount = INITIAL_HUD.carCount;
  protected get carA(): DeformableCar {
    return this.cars[0]!;
  }
  protected disposed = false;
  protected last = 0;
  /** Set by `advance` for its frames: the frame's wall seconds as given. Its stamps ride the wall clock, whose size rounds `now - last` (the slow-mo's hold and the pacer's sim time then moved with the time of day). */
  protected advanceDt: number | null = null;
  /** Set by `advance` on its silent frames: the frame steps everything but the post-chain draw. */
  protected skipDraw = false;
  protected readonly clock = phaseClock();
  /** The HUD's time setting, null for automatic; `clock.userTimeScale` is what it comes to where he is (`EngineInput.applyTime`). */
  protected timeSetting: number | null = null;
  /** How many times normal the open world runs, by whole beats (`FastTime`): 1 for everything the clock's scale does. */
  protected speed = 1;
  protected readonly fast = new FastTime();
  /** The wall seconds of a fast frame, for the eye and the ear; null when a frame's own are the city's too. */
  protected eyeDt: number | null = null;
  protected fps = 0;
  /** Main-thread ms the last `tickInner` took (sim, camera, FX, draw submit): what the quality governors read as frame work. */
  protected workMs = 0;
  /** The part of `workMs` that is the draw (`scene.sync` and `Cinematics.render`'s submit; 0 on a silent frame): what the detail and render-scale governors change. */
  protected renderMs = 0;
  /** The tier-gated present work of the last frame (`takeTierWork`: contour relax, crease blur): Auto FX reads it as render, since its tier switches it on. */
  protected tierWorkMs = 0;
  protected impactKph: number | null = null;
  protected elapsedWall = 0;
  protected elapsedSim = 0;
  protected impactLight!: THREE.PointLight;
  protected stage!: WorldStage;
  protected cine!: Cinematics;
  /** The automatic FX tier (`present/auto-fx.ts`); `fxFrame` applies it. */
  protected autoFx!: AutoFx;
  /** The Ultra tier is being fetched (`setFxTier`); the HUD shows it. */
  protected fxLoading = false;
  /** The distance detail's rung (`present/detail-governor.ts`), chosen by how the match runs; `fxFrame` applies it to `detail` while the tier is automatic. */
  protected detailGov!: DetailGovernor;
  /** The player's Draw distance, Render scale and Shadows over Auto (`present/player-quality.ts`). */
  protected quality!: PlayerQuality;
  protected impactLightLife = 0;
  protected envMap: THREE.Texture | null = null;
  /** The outdoor sky-over-ground environments the cars reflect (`chooseEnvironment`), built once a look. */
  protected daylight: DaylightEnv | null = null;
  /** What `chooseEnvironment` last chose: -2 none yet (the studio's load or a scene change asks again), -1 Ultra's own, 0 the studio's, 1 + a look the daylight's. */
  protected envChoice = -2;
  protected debris!: DebrisSystem;
  protected readonly wheels = new WheelBatch(MAX_CARS * 4, (car) => this.detail.isFar(car));
  protected readonly lampBatch = new LampBatch(MAX_CARS * 2);
  protected readonly partBatch = new PartBatch(MAX_CARS);
  protected readonly seated = new SeatedDrivers((car) => this.detail.isMid(car));
  protected readonly coverBatch = new CoverBatch(MAX_CARS);
  protected lampLights!: LampLights;
  protected sparks!: SparkSystem;
  protected fountains!: Fountains;
  protected glassDots!: GlassDotSystem;
  protected smoke!: TireSmokeSystem;
  protected ragdolls!: RagdollSystem;
  /** The player's trip out of the car and back (the offline fleet's): built after the ragdolls it stands up. */
  protected onFoot!: OnFootDirector;
  /** The player's grappling cable (aim, fire, retract, cut): the HUD's touch buttons call it. */
  tether!: TetherDirector;
  protected audio!: GameAudio;
  /** The sim's hits, slides and panes as sound events: what the scenes report here, `GameAudio` plays. */
  protected audioFeed!: AudioFeed;
  protected hudAcc = 0;
  protected resizeObs!: ResizeObserver;
  private ring!: THREE.Mesh;
  protected barrier!: JerseyBarrier;
  protected barrierHits: boolean[] = [];
  /** The range's sand field and distance signs: built on first entering the range, shown in that scene only. */
  protected rangeArt: THREE.Group | null = null;
  protected readonly rangeRun = new RangeRun();
  /** The Range's driver-driven minigames (long jump, high jump, Ring Fling): their session, floor, art and throw bookkeeping. */
  protected readonly minigames = new Minigames();
  /** The Lab's set and throw readback; its workshop art and flick are built on first entering the Lab. */
  protected readonly lab = new Lab();
  protected labArt: LabArt | null = null;
  protected labFlick: LabFlick | null = null;
  /** Every player's look this browser draws (its own and its netplay peers'); worn on each dress (`dressCar`). */
  protected readonly looks = new PlayerLooks();
  /** The rival spray of every AI car of a race or derby (`rivalSeedOf`): one bitmap per car slot, worn on each dress (`dressCar`). */
  protected readonly rivals = new RivalLooks();
  /** The garage's room, standing driver and spray can; built on first entering the garage. */
  protected garage: Garage | null = null;
  /** The showcase's set; built on first entering it. */
  protected showcase: Showcase | null = null;
  protected fxPoofed = false;
  protected sparkAt = -10;
  protected deadSmokeAcc: number[] = [];
  /** Per car: `elapsedWall` when it vaporized (fleet disc); unset while it is in play. */
  protected vaporAt: number[] = [];
  /** The camera cone every cosmetic skip asks (`present/witness.ts`); `scheduleSkins` and `flushVisibleSkins` read the camera into it. */
  protected readonly witness = new Witness();
  /** Which cars the camera cannot see for a solid, so their tyre hold waits (`holdSlack`). */
  protected readonly cover = new CarCover();
  protected lodFrame = 0;
  /** Per car index: skin stride from the last LoD pass (0 = off-screen). */
  protected lodStride: number[] = [];
  /** Distance detail for every car (`present/car-detail.ts`); `CrashEngine` runs it once a frame before the draw. */
  protected readonly detail = new CarDetail();
  protected squash = INITIAL_HUD.squash;
  /** Slot 0's car type: the HUD's pick for the player's car (`setPlayerCar`, `setDriver`); the Stack drops it in every slot. */
  protected playerCar: DriverCar = DRIVER_CARS[0]!;
  /** Which scene's car types the cars were last built for (`followSceneTypes`): the Stack's, the Lab's or the fleet's (""). */
  private typedFor = "";
  /** Race police chase: cars `policeFrom … policeFrom + policeCount − 1` are built as police (`setPolice`). */
  private policeFrom = 0;
  private policeCount = 0;
  protected buckle = INITIAL_HUD.buckle;
  protected fxDensity = INITIAL_HUD.fxDensity;
  protected musicVolume = INITIAL_HUD.musicVolume;
  protected engineVolume = INITIAL_HUD.engineVolume;
  protected tyreVolume = INITIAL_HUD.tyreVolume;
  protected crashVolume = INITIAL_HUD.crashVolume;
  protected glassVolume = INITIAL_HUD.glassVolume;
  protected worldVolume = INITIAL_HUD.worldVolume;
  protected uiVolume = INITIAL_HUD.uiVolume;
  /** The HUD's cel look (`CrashHudState.celLook`): null = Auto. */
  protected celLook = INITIAL_HUD.celLook;
  /** The HUD's procedural sky, halftone, hatching and rim light (`CrashHudState`): null = the picture strip / off. */
  protected proceduralSky = INITIAL_HUD.proceduralSky;
  protected halftone = INITIAL_HUD.halftone;
  protected hatching = INITIAL_HUD.hatching;
  protected rimLight = INITIAL_HUD.rimLight;
  /** This player's own Weather pick (`CrashHudState.weather`). */
  protected weather: WeatherChoice = INITIAL_HUD.weather;
  /** The HUD's Minds (`CrashHudState.minds`): null = Auto. */
  protected minds = INITIAL_HUD.minds;
  /** The HUD's Voices (`CrashHudState.speech`). */
  protected speech = INITIAL_HUD.speech;
  /** How the open world's compass and minimap are shown (`CrashHudState`). */
  protected cityLook: CityLook = { compass: INITIAL_HUD.compass, compassFriends: INITIAL_HUD.compassFriends, minimap: INITIAL_HUD.minimap, northUp: INITIAL_HUD.northUp };
  protected materialStrength = INITIAL_HUD.materialStrength;
  protected contourStrength = INITIAL_HUD.contourStrength;
  protected candyStrength = INITIAL_HUD.candyStrength;
  protected speedMin = INITIAL_HUD.speedMin;
  protected speedMax = INITIAL_HUD.speedMax;
  protected balls: RampBall[] = [];
  protected poles: LampPole[] = [];
  /** The fleet's rigs as prisms of one store (`RigSolids`), and which of its knockable ones a car has knocked. */
  protected readonly rigs = new RigSolids();
  protected readonly rigKnocked = new Uint8Array(RIG_BALL_FIRST + RIG_BALLS);
  /** Per car, how long (s of the effects' clock) its engine still burns after a crash (`armEngineSmoke`). */
  protected smokeLeft: number[] = [];
  protected readonly compactor = new CompactorRig();
  protected compactFxAt = 0;
  protected press!: CompactorPress;
  protected pistons = new PistonRig();
  protected pistonBank!: PistonBank;
  protected pistonSelected = 0;
  /** A shot went off since the car was parked; the loop (`stepPistonLoop`) re-parks for the next one. */
  protected pistonFired = false;
  /** Last shot fired all eight: show the whole bank, not just the selected ram. */
  protected pistonAll = false;
  /** Wall seconds since the last shot (loop pacing). */
  protected pistonSinceFire = 0;
  protected pistonFxAt = 0;
  protected doorRig = new DoorRig();
  /** The stack scene's drops and settings (`scenes/stack-rig.ts`). */
  protected readonly stack = new StackRig();
  protected doorRam!: DoorRam;
  /** Last finished door shot, for the HUD. */
  protected doorShot: RamShot | null = null;
  protected doorFx = false;
  /** The fleet's jump ramps (`showRamps`) and the corkscrew scene's channel. */
  protected ramps!: FleetRamps;
  protected corkscrew!: Corkscrew;
  protected derby = new DerbyMatch();
  /** The derby arena's ground and the prisms on it (`scenes/derby-ground.ts`), active while a derby is up. */
  protected readonly derbyGround = new DerbyGround();
  /** Netplay host: peers' cars and names. A derby seats them (`derbySeated`) when a match begins, which bumps `derbyRound`. */
  protected netSeats: ReadonlyMap<number, string> = new Map();
  protected derbySeated = new Set<number>();
  protected derbyRound = 0;
  protected seat = new DriverSeat();
  protected keys = new Set<string>();
  /** Watches race key presses for the Konami code (`RaceField.revealSecret`). */
  protected readonly konami = new KonamiCode();
  protected readonly pad = new GamepadInput();
  protected readonly raycaster = new THREE.Raycaster();
  protected readonly ndc = new THREE.Vector2();
  protected arena!: THREE.Group;
  protected winnerSpot!: WinnerSpot;
  protected view!: ChaseCamera;
  protected trace!: TraceRecorder;
  /** Decides who is thrown out of which car (`stepWorld` runs it each step through `world.ejection`). */
  protected readonly ejection = new EjectionWatch();
  protected readonly world = newWorld([], null, this.ejection);
  /** Sandbox floor, grid and rings: hidden while a race course is up. */
  protected readonly studio: THREE.Object3D[] = [];
  protected sun!: THREE.DirectionalLight;
  protected race!: RaceDirector;
  /** The user's car count: the sandbox scenes run it, a scene with its own field borrows `carCount` and gives this back. Written by `setCarCount` and `resetDefaults` only. */
  protected sandboxCars = INITIAL_HUD.carCount;
  /** The scene sets its own car count: the sandbox slider and a link's `cars=` leave it alone. */
  protected get ownsField(): boolean {
    return this.race.active || OWN_FIELD_SCENES[this.sceneId] === true;
  }

  protected tryUnlockAudio(): void {
    if (this.audioOn) this.audio.unlock();
  }

  /** A menu or HUD cue (select, confirm, back, open, close, pickup, alert): a sound when audio is on and unlocked. */
  uiSound(name: UiName): void {
    if (this.isHeard) this.audio.playUi(name);
  }

  /** Whether a sound may be started: sound is on and its clock runs. While he watches a fast city the clock stands still, and all that was started on it would go off at once when it runs again. */
  protected get isHeard(): boolean {
    return this.audioOn && this.speed <= WATCHES_ABOVE;
  }

  protected live(): DeformableCar[] {
    const n = this.carCount;
    const buf = this.liveBuf;
    if (buf.length !== n) buf.length = n;
    for (let i = 0; i < n; i++) buf[i] = this.cars[i]!;
    return buf;
  }

  /** Times the scene was cleared, mod 128; every snapshot carries it so a netplay client clears its own scene when it moves (`Snapshot.clearGen`). */
  private clears = 0;

  /** Empties every system a run leaves behind (`clearTransients`). Add a new debris-like system here and to `Transients`. */
  protected clearLocal(): void {
    clearTransients({ cars: this.cars, poles: this.poles, debris: this.debris, sparks: this.sparks, fountains: this.fountains, glassDots: this.glassDots, smoke: this.smoke, ragdolls: this.ragdolls, rangeRun: this.rangeRun, foliage: this.race.foliage, cine: this.cine });
    // Cars that are only hidden (the podium's) keep no room in the cover draws either.
    this.coverBatch.clear();
    this.onFoot?.reset();
    this.tether?.clear();
  }

  /** A scene change, loop, reset or race start: the scene is emptied, the ejection watch forgets its history and netplay clients are told (their snapshots carry `clearGen`). */
  protected clearScene(): void {
    this.clears = (this.clears + 1) & 127;
    this.ejection.reset();
    this.clearLocal();
  }

  protected clearGen(): number {
    return this.clears;
  }

  /** The field a sandbox scene gets back: the player's (`sandboxCars`), grown to cover every car a room's peer is seated in (a peer who joined mid-derby). */
  protected sandboxField(): number {
    let n = this.sandboxCars;
    for (const i of this.netSeats.keys()) n = Math.max(n, i + 1);
    return n;
  }

  /** The field is `n` cars; a car built now for slot `i` wears `bodyOf(i)` when that is not null, else the slot's own. */
  protected ensureCars(n: number, bodyOf?: (i: number) => CarStyleId | null): void {
    const count = THREE.MathUtils.clamp(Math.round(n) || 1, 1, MAX_CARS);
    this.carCount = count;
    while (this.cars.length < count) {
      const body = bodyOf?.(this.cars.length) ?? null;
      this.cars.push(this.buildCar(this.cars.length, body === null ? undefined : { cls: STYLE_CLASS[body], style: body }));
    }
    for (let i = 0; i < this.cars.length; i++) {
      this.cars[i]!.group.visible = i < count;
    }
    this.barrierHits = Array.from({ length: count }, () => false);
    while (this.smokeLeft.length < count) this.smokeLeft.push(0);
    this.smokeLeft.length = count;
    if (this.seat.carIndex >= count) this.seat.clear();
  }

  /** Every car past the first `n` leaves the scene and is freed (`ensureCars` builds the slots again when a field needs them). */
  protected dropCars(n: number): void {
    while (this.cars.length > n) this.freeCar(this.cars.pop()!);
  }

  /** `car` leaves the scene and is freed. The cover draws forget every part they hold and take the living cars' again at the next draw, so a car that is gone keeps no room. */
  protected freeCar(car: DeformableCar): void {
    this.scene.remove(car.group);
    car.dispose();
    this.coverBatch.clear();
  }

  /** The bench's one body for every non-police car (`?bench=strip&same=`). Not a setting: the HUD, the hash and storage never see it. */
  private oneBody: CarType | null = null;

  /** Every non-police car wears `style` (null: the fleet's mix again), rebuilt at once where it differs. */
  useOneBody(style: CarStyleId | null): void {
    this.oneBody = style ? { cls: STYLE_CLASS[style], style } : null;
    this.retypeCars();
  }

  /** What car slot `i` is now: a police cruiser inside the race's police range, else the bench's one body, else the Lab's car or `slotType`. */
  private slotCar(i: number): CarType {
    return this.isPolice(i) ? { cls: "police", style: "police" } : (this.oneBody ?? (this.showLab && i < this.lab.types.length ? this.lab.types[i]! : slotType(i, this.playerCar, this.showStack)));
  }

  protected buildCar(i: number, type: CarType = this.slotCar(i)): DeformableCar {
    const { cls, style } = type;
    const base = FLEET_PAINT[i % FLEET_PAINT.length]!;
    const paint: CarPaint =
      i < FLEET_PAINT.length ? base : { ...base, name: `${base.name}-${Math.floor(i / FLEET_PAINT.length) + 1}` };
    const car = new DeformableCar(paint, this.scene, (origin, vel, count) => this.witness.sees(origin, FX_REACH.glass) && this.glassDots.burst(origin, vel, count), style);
    assignClass(car, cls);
    car.group.visible = false;
    car.group.userData.carIndex = i;
    this.scene.add(car.group);
    generalizeFields(car);
    generalizeFields(car.deform);
    this.queueWarm();
    return car;
  }

  /** Race police chase: car `i` (never the player's) is in the police range set by `setPolice`. */
  private isPolice(i: number): boolean {
    return i > 0 && i >= this.policeFrom && i < this.policeFrom + this.policeCount;
  }

  /**
   * Race police chase: cars `from … from + count − 1` are police cruisers; every police car below `from`
   * is rebuilt as its fleet self. Cars past the range keep their look until a field needs them (no
   * rebuild churn between races).
   */
  protected setPolice(from: number, count: number): void {
    this.policeFrom = from;
    this.policeCount = count;
    for (let i = 1; i < Math.min(this.cars.length, from + count); i++) {
      if ((this.cars[i]!.style.id === "police") !== this.isPolice(i)) this.rebuildCar(i);
    }
  }

  /** Car `i` rebuilt as what its slot is now (`slotCar`), keeping its visibility. */
  protected rebuildCar(i: number): void {
    const old = this.cars[i]!;
    this.freeCar(old);
    const car = this.buildCar(i);
    car.group.visible = old.group.visible;
    this.dressCar(car);
    this.cars[i] = car;
  }

  /**
   * The Stack puts the player's pick in every slot, the Lab its layout's cars and every other scene the fleet's: when the scene
   * changed between them, every car whose body or class is not its slot's now is rebuilt (hidden ones too, so a later bigger
   * field is already right).
   */
  protected followSceneTypes(): void {
    const typedFor = this.showStack ? "stack" : this.showLab ? "lab" : "";
    if (typedFor === this.typedFor) return;
    this.typedFor = typedFor;
    this.retypeCars();
  }

  /**
   * Rebuilds every car that is not what its slot is now; true when any was. In the Lab a slot past the set's cars is a hidden
   * spare and keeps its body: rebuilding three spares to the fleet's bodies on every set change (and back to sedans on the
   * next) was the set picker's hitch (25-42 ms on desktop, the bench's 165 ms frame at 4x).
   */
  protected retypeCars(): boolean {
    let changed = false;
    for (let i = 0; i < this.cars.length; i++) {
      if (this.showLab && i >= this.lab.types.length) continue;
      const car = this.cars[i]!;
      const want = this.slotCar(i);
      if (car.style.id === want.style && carClass(car) === want.cls) continue;
      this.rebuildCar(i);
      changed = true;
    }
    return changed;
  }

  /** Netplay client: car `i` takes the host's body style and class, rebuilt only when either differs. */
  matchCar(i: number, style: CarStyleId, cls: VehicleClassId): void {
    const old = this.cars[i];
    if (!old || (old.style.id === style && carClass(old) === cls)) return;
    this.freeCar(old);
    const car = this.buildCar(i, { cls, style });
    car.group.visible = i < this.carCount;
    this.dressCar(car);
    this.cars[i] = car;
  }

  protected dressCar(car: DeformableCar): void {
    car.deform.squash = this.squash;
    car.deform.buckle = this.buckle;
    car.deform.setMode(this.deformMode);
    car.setRigVisible(this.showRig);
    car.deform.setParticlesVisible(this.showParticles, car.group);
    // Dress it as its class, and arm the slider's kill travel (a derby's is shorter).
    const cls = carClass(car);
    assignClass(car, cls);
    armKill(car.deform, killClass(car), HANDLING.realism, this.derbyMode ? "derby" : "default");
    const slot = car.group.userData.carIndex as number;
    const look = this.looks.of(slot, this.ownCar());
    // A cop wears its livery: under its player's spray (bare texels show it), else as its own.
    if (look) look.carSpray.underlay(copPaint(drawnStyle(car.style), look.carSpray.layout));
    // A car with no player's look wears its rival spray when the race or derby has one for it (the first dress runs before `race` is assigned).
    const seed = look || !this.race ? null : rivalSeedOf(slot, this.race, this.derbyMode ? { round: this.derbyRound, seated: this.derbySeated } : null);
    if (seed === null) wearCarLook(car, look?.car ?? NO_CAR_PICK, look?.carSpray ?? copSpray(drawnStyle(car.style), this.deviceClass));
    else wearCarLook(car, NO_CAR_PICK, this.rivals.of(seed, slot, lookColours(car, NO_CAR_PICK).body));
    applyScratch(car);
    applyCarFinish(car.group, finishForTier(this.cine.tier));
  }

  /** The car the player got into on foot and drives instead of his own (`adoptCar`), null while he drives his own. */
  protected adoptedCar: number | null = null;

  /** This browser's own car: its netplay seat as a guest, else the player's car 0. It wears his car pick and spray (`PlayerLooks`), whatever car he drives. Read many times a frame: `NetPlay.ownCar` is a field, `status()` builds an object. */
  protected ownCar(): number {
    return this.net.client ? this.net.ownCar : 0;
  }

  /** The car this browser's player drives: his own, or the one he took in the free roam while he still drives it. His person (look, spray) is the driver of that one; the car keeps its own paint. */
  protected drivenCar(): number {
    const adopted = this.adoptedCar;
    if (adopted !== null && this.race?.free === true && this.race.self === adopted) return adopted;
    return this.ownCar();
  }


  protected traceSetup(): TraceSetup {
    return {
      barrier: this.barrierUp,
      barrierYaw: this.barrier.yaw,
      squash: this.squash,
      buckle: this.buckle,
      fxDensity: this.fxDensity,
      balls: this.ballsUp,
      ramps: this.rampsUp,
      compactor: this.showCompactor,
      compactFace: this.compactor.face,
      compactStage: this.showCompactor ? this.compactor.stage : "open",
      carCount: this.carCount,
      speedMin: this.speedMin,
      speedMax: this.speedMax,
      scene: this.sceneId,
      seed: this.sceneSeed,
      night: this.stage.night,
      wet: this.stage.wet,
      realism: HANDLING.realism,
      fxTier: this.cine.tier,
      loop: this.looping,
      autoSlomo: this.autoSlomo,
      userTimeScale: this.timeSetting,
      deformMode: this.deformMode,
      playerClass: this.playerCar.cls,
      viewW: this.renderer.domElement.width,
      viewH: this.renderer.domElement.height,
      pixelRatio: this.renderer.getPixelRatio(),
      dpr: globalThis.devicePixelRatio ?? 1,
    };
  }

  protected traceClock(): TraceClock {
    return {
      wall: this.elapsedWall,
      sim: this.elapsedSim,
      phase: this.clock.phase,
      timeScale: this.clock.timeScale,
      closing: this.fleetClosing(),
      barrierHit: this.barrierHits.some(Boolean),
      camera: this.camera,
      rig: this.cameraRig(),
      follow: this.followedCar()?.paint.name ?? null,
    };
  }

  protected beginTrace(): void {
    this.trace.begin(this.traceSetup(), this.live(), this.traceClock());
  }

  protected fleetClosing(): number {
    if (this.showCompactor) return COMPACTOR.speed * 2;
    if (this.showPistons) {
      let u = 0;
      const heads = this.pistons.heads;
      for (let k = 0; k < heads.length; k++) u = Math.max(u, heads[k]!.u);
      return u;
    }
    if (this.showDoors) return this.doorRig.u;
    const cars = this.live();
    if (cars.length < 2) return cars[0]?.velocity.length() ?? 0;
    let best = 0;
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const d = cars[i]!.velocity.distanceTo(cars[j]!.velocity);
        if (d > best) best = d;
      }
    }
    return best;
  }
  protected followedCar(): DeformableCar | null {
    return this.seat.mode !== "global" && this.seat.carIndex >= 0 && this.seat.carIndex < this.carCount
      ? this.cars[this.seat.carIndex]!
      : null;
  }

  /** The hardest hit on the watched car since the last frame (closing m/s): `shakeOnHits` hands it to the camera once. */
  private hitClosing = 0;

  /** Car `i` was hit, closing at `closing` m/s (a car pair, a wall or prop, the slab); only the car the seat drives or follows counts. */
  protected noteHit(i: number, closing: number): void {
    if (this.seat.mode !== "global" && i === this.seat.carIndex && closing > this.hitClosing) this.hitClosing = closing;
  }

  /** Once a frame, before the shake decays: the watched car's hardest hit shakes its view (`ChaseCamera.jolt`), and the driver's pad rumbles by the same closing speed. */
  protected shakeOnHits(): void {
    if (this.hitClosing <= 0) return;
    this.view.jolt(this.hitClosing);
    if (this.rumble && this.seat.mode === "drive" && impactRumble(this.hitClosing, this.rumbleFx)) this.playRumble();
    this.hitClosing = 0;
  }

  /** Gamepad rumble on hits, hard landings and slides (the HUD's Rumble setting). */
  protected rumble = INITIAL_HUD.rumble;
  /** The boost zoom blur while the car the view follows, driven or watched, boosts (the HUD's Boost zoom setting). */
  protected boostZoom = INITIAL_HUD.boostZoom;
  protected showTurns = INITIAL_HUD.showTurns;
  /** The user's Reflections setting: Ultra on WebGPU mirrors the street in the cars (`StreetMirror`). */
  protected reflections = INITIAL_HUD.reflections;
  /** The user's Puddles setting: Ultra on WebGPU stands water on wet pavement (`puddle-nodes.ts`). */
  protected puddles = INITIAL_HUD.puddles;
  private readonly rumbleFx: Rumble = { weak: 0, strong: 0, ms: 0 };
  /** Seconds until the slide's buzz may play again: it waits out a hit's or a landing's longer effect, which a new effect would cut short. */
  private slideClock = 0;

  /** Send `rumbleFx` to the pad; nothing plays without one. */
  private playRumble(): void {
    if (this.pad.rumble(this.rumbleFx)) this.slideClock = this.rumbleFx.ms / 1000;
  }

  /** Once a frame, after the camera: a landing the drive camera saw (taken even when it does not rumble, so a stale one never plays later) and, driving, a slide's light buzz. */
  protected rumbleFrame(wallDt: number): void {
    const cam = this.view.drive;
    const fall = cam.landFall;
    cam.landFall = 0;
    const car = this.followedCar();
    if (!this.rumble || this.seat.mode !== "drive" || !car) return;
    if (fall > 0) {
      landingRumble(fall, this.rumbleFx);
      this.playRumble();
    }
    this.slideClock -= wallDt;
    if (this.slideClock <= 0 && slideRumble(car.drive.slide, this.rumbleFx) && this.pad.rumble(this.rumbleFx)) this.slideClock = SLIDE_EVERY;
  }

  /** Where the first hit coming lands, as of the last `contactEta`. */
  protected readonly predicted: PredictedHit = { x: 0, y: 0, z: 0, nx: 1, nz: 0, a: null, b: null };
  private fudgedAt = -Infinity;
  /**
   * Sim seconds to the first hit coming between the live cars, or a car and the slab (`pairEta`), Infinity if none; `predicted` says where.
   * After a crash (`struck`) only a pair closing as hard as an impact counts (`IMPACT_MIN`): the wrecks lie touching.
   */
  protected contactEta(): number {
    const cars = this.live();
    for (let i = 0; i < cars.length; i++) cars[i]!.refreshBasis();
    if (struck(this.clock)) return pairEta(cars, this.predicted, IMPACT_MIN);
    const eta = pairEta(cars, this.predicted);
    return this.barrierUp ? this.barrier.contactEta(cars, eta, this.predicted) : eta;
  }
  /**
   * Sparks and dust on a hit's point before the cars meet, where the contact is still being worked out: the slow-mo has
   * eased in (the sandbox's `fudgePredicted`, the reel's `fudge`). `strength` (0..1, `fudgeStrength`) scales the burst.
   */
  protected fudgeContact(at: THREE.Vector3, normal: THREE.Vector3, strength: number): void {
    this.sparks.poof(at, normal, 10 * this.fxDensity * strength, 0);
    this.debris.burst(at, normal, 4 * this.fxDensity * strength, this.paintNear(at));
  }
  /** While the pre-impact slow-mo eases in, every `FUDGE_GAP` wall s: the fudge on the predicted contact point, once its cars' drawn bodies are near it (`fudgeStrength`). */
  protected fudgePredicted(): void {
    const p = this.predicted;
    if (this.elapsedWall - this.fudgedAt < FUDGE_GAP || !p.a) return;
    const strength = fudgeStrength(p.x, p.z, p.a, p.b);
    if (strength <= 0) return;
    this.fudgedAt = this.elapsedWall;
    this.fudgeContact(_v.set(p.x, p.y, p.z), _n.set(p.nx, 0, p.nz), strength);
  }
  /** The crash's hit: slow-mo, kick, flash and burst; `crashCam` overrides the sandbox's rule for the crash cam (the reel always wants it). `source`: what the contact's height records (`HitSource`). */
  protected beginCinematic(contact: THREE.Vector3, normal: THREE.Vector3, impulse: number, crashCam?: boolean, source: Readonly<HitSource> = CAR_HIT): void {
    beginImpact(this.clock, this.autoSlomo);
    this.impactKph = impulse * 3.6;
    this.view.kick(this.carCount);
    const rigScene = this.rigScene;
    this.cine.impact(contact, normal, impulse, crashCam ?? (!rigScene && this.autoSlomo && this.clock.userTimeScale == null && this.seat.mode === "global" && !this.view.userFramed), this.crashSight(), this.clock.hold, source);
    this.impactLight.position.copy(contact);
    this.impactLight.position.y = Math.max(bornFloor(contact, 0.8), contact.y);
    this.impactLight.distance = IMPACT_LIGHT_REACH;
    this.impactLightLife = IMPACT_LIGHT_S;
    // A wall hit's contact is the car's own origin (the crash cam's point); its effects start at the bumper.
    _fxAt.copy(contact);
    if (source.wall) _fxAt.y += WALL_FX_UP;
    this.sparks.poof(_fxAt, normal, Math.min(90, 36 + impulse * 1.1) * this.fxDensity, Math.min(90, 36 + impulse * 1.1));
    const src = this.nearestCar(contact);
    this.debris.burst(_fxAt, normal, Math.min(90, 28 + impulse * 0.9) * this.fxDensity, src.lookMeshes().bodyPaint.color);
    this.smoke.plume(_fxAt, src.velocity, Math.max(8, (14 * this.fxDensity) | 0));
    this.armEngineSmoke(src);
    for (const car of this.live()) {
      if (car.crashed && car !== src) this.armEngineSmoke(car);
    }
    this.fxPoofed = true;
    // The rig scenes' hits come as this one cinematic; every other scene's reach the feed contact by contact.
    if (this.isHeard && rigScene) this.audioFeed.wall(src, impulse, contact.x, contact.y, contact.z, source.wall ? "concrete" : FIBREGLASS);
    this.emitHud();
  }

  /**
   * The scene's solids as the spectator and crash cams see them: the course's own, or the sandbox's lamp poles, barrier and
   * balls, or the derby bowl's rim and prisms (berms, containers, rails, pads). `cars`: every visible car but `followed` stands in it too (a crash cam leaves them out:
   * they are what it films). A course with no cars in it is its own sight: a copy of its solids would lose their arrays (`Sight.feet`), and every sight line would scan them object by object.
   */
  protected sceneSight(followed: DeformableCar | null, cars: boolean): Sight {
    const course = this.race.active ? this.race.courseSight() : null;
    if (course && !cars) return course;
    const occ: Occluder[] = course ? [...course.occ] : [];
    if (cars) addCars(occ, this.live(), followed);
    if (course) return { ...course, occ };
    const sandbox = new OccluderPool();
    sandbox.begin();
    this.addSandboxSolids(sandbox);
    sandbox.end();
    for (const o of sandbox.list) occ.push(o);
    if (this.derbyMode) for (const o of DERBY_OCCLUDERS) occ.push(o);
    return { ground: activeGround(), path: null, wallTop: 0, rim: this.derbyMode ? DERBY_RADIUS : Infinity, occ };
  }

  /** The sandbox's own solids (lamp poles, the barrier, the balls, the Lab's wall) into `pool`. */
  private addSandboxSolids(pool: OccluderPool): void {
    for (const pole of this.poles) {
      if (pole.intact && pole.group.visible) pool.add(pole.group.position.x, pole.group.position.z, 1, 0, 0.45, 0.45, true, 0, 5.3);
    }
    if (this.barrierUp) {
      const b = this.barrier.group.position;
      pool.add(b.x, b.z, detCos(this.barrier.yaw), detSin(this.barrier.yaw), BARRIER_HALF.x, BARRIER_HALF.z, false, 0, 0.9);
    }
    if (this.ballsUp) {
      for (const ball of this.balls) {
        const b = ball.mesh.position;
        if (ball.mesh.visible) pool.add(b.x, b.z, 1, 0, ball.radius, ball.radius, true, b.y - ball.radius, b.y + ball.radius);
      }
    }
    if (this.showLab) {
      // The wall the pegboard hangs on (the Lab's last collider): the crash cam never stands behind the board.
      const w = this.lab.colliders.at(-1)!;
      pool.add(w.x, w.z, detCos(w.yaw), detSin(w.yaw), w.hx, w.hz, false, FLOOR, w.top);
    }
  }

  private readonly chase = new ChaseSolids((pool) => this.addSandboxSolids(pool));

  /** The solids a chase, rear or orbit eye keeps its line of sight clear of (`EyeClear`), with every other car when `cars`. One shared Sight, valid until the next call. */
  protected chaseSight(cars: boolean): Sight {
    return this.chase.frame(this.race.active ? this.race.courseSight() : null, this.derbyMode, cars ? this.live() : null, this.followedCar());
  }

  /** The scene's solids and the live cars' tight boxes as they stand now: what a crash cam's eye is picked against (`carsBlock`: no eye inside a car, none with a car on its line to the hit). */
  protected crashSight(): Sight {
    return withCars(this.sceneSight(null, false), this.live());
  }

  /**
   * A driver is being thrown, his way out centred on `at` (`frame`'s z out of the pane): a heavy, very short shatter
   * (owner, 2026-10-03) fills it, pane to bonnet or door, as he crosses it, with bits of trim and dust.
   */
  protected onExit(at: THREE.Vector3, frame: THREE.Quaternion, inherit: THREE.Vector3): void {
    const k = this.fxDensity;
    this.glassDots.shatter(at, frame, EXIT_COVER, inherit, 260 * k);
    this.debris.burst(at, _v.set(0, 0, -1).applyQuaternion(frame), 14 * k, this.paintNear(at));
    this.smoke.glassDust(at, frame, EXIT_COVER, 14 * k);
  }

  /**
   * A sandbox driver left car i (`RagdollSystem` never calls this in a race or a derby): his exit plays at 1×, the
   * slow-mo `THROW_ONSET` on (`holdForThrow`, unless the hit's was held already), and the camera rides with the
   * thrown drivers from that moment (the crash cam's cuts wait), unless it follows another car or the user framed it.
   * A minigame's throw is the score the player reads off the dummy: its camera takes him whatever the user framed.
   */
  protected onThrow(i: number): void {
    if (!this.net.client && !this.rigScene) holdForThrow(this.clock);
    const followed = this.followedCar();
    const userHasTheCamera = this.view.userFramed && this.minigameMode === null;
    if (userHasTheCamera || (followed && followed !== this.cars[i])) return;
    this.ragdolls.follow();
  }

  protected nearestCar(point: THREE.Vector3): DeformableCar {
    const cars = this.live();
    let best = cars[0]!;
    let bestD = best.group.position.distanceToSquared(point);
    for (let i = 1; i < cars.length; i++) {
      const d = cars[i]!.group.position.distanceToSquared(point);
      if (d < bestD) {
        bestD = d;
        best = cars[i]!;
      }
    }
    return best;
  }


  /** The paint of the car nearest `point`: what is torn off there wears it. */
  protected paintNear(point: THREE.Vector3): THREE.Color {
    return this.nearestCar(point).lookMeshes().bodyPaint.color;
  }

  protected armEngineSmoke(car: DeformableCar): void {
    if (car.crashed) this.smokeLeft[Math.max(0, this.cars.indexOf(car))] = CRASH_SMOKE_S;
  }

  protected puffDeadEngine(car: DeformableCar, every = DEAD_PUFF_S): void {
    const m = car.deform.massWorld("engineL");
    _v.copy(m);
    _v.y = Math.max(bornFloor(m, 0.35), m.y);
    if (this.witness.sees(_v, FX_REACH.smoke)) this.smoke.wisp(_v, car.velocity, every);
  }

  protected puffEngine(car: DeformableCar): void {
    if (!car.crashed || !car.deform.massActive) return;
    if (car.deform.drivetrainAlive && car.deform.partCompression("bonnet") < 0.08) return;
    const n = Math.max(1, (2 * this.fxDensity) | 0);
    for (let k = 0; k < ENGINE_MASSES.length; k++) {
      const m = car.deform.massWorld(ENGINE_MASSES[k]!);
      _v.copy(m);
      const ground = bornFloor(m, 0);
      // A wreck on its wheels billows from the road under its engine; one on its roof or side, on another car or in the air, from the engine itself.
      if (car.group.matrixWorld.elements[5]! >= FLIPPED_UP_Y && car.group.position.y - ground < OFF_ROAD_M) _v.y = ground + 0.12;
      if (this.witness.sees(_v, FX_REACH.smoke)) this.smoke.plume(_v, car.velocity, n, 1 / SMOKE_PUFF_HZ);
    }
  }
  /** The orbit paces the piston loop: turning, untouched by the user, and visibly moving. */
  protected pistonHopSynced(): boolean {
    return this.autoRotate && !this.view.userFramed && !this.clock.reduceMotion && this.seat.mode !== "drive";
  }

  protected resize = (): void => {
    const parent = this.canvas.parentElement ?? this.canvas;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    this.renderer.setSize(w, h, false);
    this.cine.post.setSize();
    this.fitLens();
  };
  /** The camera's lens for the canvas's new size (`EngineReel`: the results reel frames the part the sheet leaves free). */
  protected abstract fitLens(): void;

  /** The studio environment (public/env-studio.hdr, RGBE) prefiltered to PMREM at boot. Settles once attached or failed. */
  protected async attachStudioEnv(): Promise<void> {
    const glRenderer = glRendererOf(this.renderer);
    const stillWanted = (): boolean => !this.disposed;
    const env = this.webgpu !== null ? await loadStudioEnvGpu(this.webgpu, stillWanted) : glRenderer === null ? null : await loadHdrEnv(glRenderer, STUDIO_ENV_URL, stillWanted);
    if (!env) return;
    // Ultra's sky, worn already, stays: the studio's is chosen for its scenes once Ultra is off.
    if (this.cine.ultra?.isWorn !== true) this.scene.environment = env;
    this.scene.environmentIntensity = this.stage.envIntensity;
    this.envMap?.dispose();
    this.envMap = env;
    this.envChoice = -2;
  }

  /** Scenes that stand in a studio, not outdoors: they keep the studio environment. */
  protected studioScene(): boolean {
    return this.sceneId === "garage" || this.sceneId === "showcase" || this.sceneId === "lab";
  }

  /** Once a frame (a compare of two small integers): the environment follows the scene and the time of day, outdoors the sky over the ground, in a studio scene the studio's, while Ultra is worn its own. */
  protected chooseEnvironment(): void {
    const glRenderer = glRendererOf(this.renderer);
    if (!this.envMap || (glRenderer === null && this.webgpu === null)) return;
    const look = this.stage.envLook;
    const choice = this.cine.ultra?.isWorn === true ? -1 : this.studioScene() ? 0 : 1 + TIMES_OF_DAY.indexOf(look);
    if (choice === this.envChoice) return;
    this.envChoice = choice;
    if (choice === -1) return;
    this.scene.environment = choice === 0 ? this.envMap : this.daylightNow();
    this.scene.environmentIntensity = this.stage.envIntensity;
  }

  /** The outdoor environment of the time of day (`DaylightEnv`): the first ask of each prefilters it. */
  protected daylightNow(): THREE.Texture {
    const gpu = this.webgpu;
    this.daylight ??= new DaylightEnv(gpu !== null ? (equirect) => gpu.prefilter(equirect) : webglPrefilter(glRendererOf(this.renderer)!));
    return this.daylight.get(this.stage.envLook, this.stage.sunOffset);
  }

  protected buildWorld(): void {
    this.stage = new WorldStage(this.scene);
    this.sun = this.stage.sun;
    this.studio.push(this.stage.ground);

    const grid = new THREE.GridHelper(60, 30, 0x2a2c32, 0x18191e);
    grid.position.y = LINE_LIFT;
    this.scene.add(grid);
    this.studio.push(grid);

    const ringGeo = new THREE.RingGeometry(2.15, 2.32, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xd8d4cc,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    this.ring = groundMesh(ringGeo, ringMat, "decal");
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.03;
    this.scene.add(this.ring);
    this.studio.push(this.ring);

    const inner = groundMesh(
      new THREE.RingGeometry(0.12, 0.22, 24),
      new THREE.MeshBasicMaterial({ color: 0xd8d4cc, transparent: true, opacity: 0.35, side: THREE.DoubleSide, forceSinglePass: true }),
      "decal",
    );
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.03;
    this.scene.add(inner);
    this.studio.push(inner);

    buildRampBalls(this.scene, this.balls);

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const pole = makeLamp();
      pole.position.set(detSin(a) * 16, 0, detCos(a) * 16);
      this.scene.add(pole);
      this.poles.push({ group: pole, intact: true, radius: 0.12, kicked: new Set() });
    }
  }
}
