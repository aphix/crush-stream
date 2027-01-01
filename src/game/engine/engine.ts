// First: every quaternion built from here on, constants at load included, takes the engine-identical trig (kernel/three-trig.ts).
import "../kernel/three-trig.ts";
import { takeTierWork } from "../kernel/tier-work.ts";
import { base64Of } from "../kernel/base64.ts";
import type { SubmitContext } from "../match/types.ts";
import { DERBY_CLIP } from "../match/highlights.ts";
import { encodeSaved } from "../net/reel-codec.ts";
import { HANDLING } from "../vehicle/vehicle-classes.ts";
import { COUNT, countPart, lapPart, PART } from "../kernel/frame-parts.ts";
import * as THREE from "three";
import { DeformableCar } from "../vehicle/car.ts";
import type { BodyStyle } from "../vehicle/car-variants.ts";
import { hidingSight, inLeaves, sightLine, type Occluder, type Sight } from "../present/spectate-cam.ts";
import { holdDrift, holdHidden, holdWaits } from "./skin-hold.ts";
import { EYE_HEIGHT } from "../ai/openworld-crime/crime-constants.ts";
import { PISTON_ORBIT_RATE, PistonBank } from "../present/engine-pistons.ts";
import { DoorRam } from "../present/engine-doors.ts";
import { sliceSpeed } from "../contact/sat.ts";
import { PACE_BUDGET_MS, SimPacer } from "./sim-pace.ts";
import { QUALITY_QUERY, SETTING_KEY, SUN_EDGE_QUERY } from "./constants.ts";
import { PoseBlend } from "../present/pose-blend.ts";
import { INITIAL_HUD, type HudStore } from "../hud/hud-store.ts";
import { withoutRoom } from "../hud/share-url.ts";
import { easeTimeScale, PILE_SLOMO, PileSlomo, PRE_IMPACT_LEAD, preImpact, stepPhase, struck } from "../match/phase.ts";
import { settleStep, stepWorld } from "./world-step.ts";
import { lap, PHASE, startLaps } from "./sim-phases.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { GROUND_LEVEL, LAB_PRESET } from "../scenes/constants.ts";
import { groundMaterial, levelOrder } from "../scenes/ground-stack.ts";
import { carClass, damageStage, STYLE_CLASS, stepGridRev } from "../vehicle/vehicle-classes.ts";
import { makeJerseyBarrier, makePoolTexture } from "../present/engine-world.ts";
import { MIN_SIM_DT } from "../present/constants.ts";
import { Cinematics } from "../present/engine-cine.ts";
import { CAR_HIT, WALL_HIT } from "../present/hit-foot.ts";
import { setReliefDevice } from "../present/surface-relief.ts";
import { FX_TIERS } from "../present/engine-post.ts";
import { SKY_MODES } from "../present/sky-dome.ts";
import { sceneryShare } from "./scenery-share.ts";
import { CarFades } from "../present/car-fades.ts";
import { CarsOnStreet } from "../present/cars-on-street.ts";
import { PartsOnCurb } from "../present/parts-on-curb.ts";
import { setDrawnStreet } from "../present/street-lift.ts";
import { CarSnow } from "../present/car-snow.ts";
import { FadeDoors } from "../present/fade-doors.ts";
import { AutoFx, gpuRenderer, pageDeviceClass, type DeviceClass } from "../present/auto-fx.ts";
import { makeScreens, turnScreens } from "../present/screens/screen-atlas.ts";
import { PHONE_LEVEL } from "../present/car-detail.ts";
import { DetailGovernor } from "../present/detail-governor.ts";
import { DRAW_DISTANCES, knobValue, PlayerQuality, RENDER_SCALES, SHADOW_QUALITIES } from "../present/player-quality.ts";
import { makeRenderer, openWebGpu } from "./engine-renderer.ts";
import { RENDERER, WEBGPU_REFUSED, type RendererKind } from "../kernel/renderer-kind.ts";
import { hasWebGpu } from "../present/gpu-adapter.ts";
import { glRendererOf } from "../present/game-renderer.ts";
import type { DeviceLoss, WebGpuBoot } from "../present/gpu-frame.ts";
import { checkUploads, uploadCheckAsked } from "./upload-check.ts";
import { DebrisSystem, SparkSystem, GlassDotSystem, TireSmokeSystem } from "../present/engine-fx.ts";
import { Fountains } from "./engine-fountains.ts";
import { GameAudio, type AmbientScene } from "../present/game-audio.ts";
import { GolfBallArt } from "../present/golf-ball-art.ts";
import { propSoundMat } from "../present/hit-sound.ts";
import { AudioFeed, FIBREGLASS } from "./engine-audio-feed.ts";
import { AudioEffects } from "./engine-audio-effects.ts";
import { BarkFeed } from "./engine-audio-barks.ts";
import { FootstepFeed } from "./engine-audio-steps.ts";
import { coursePlace, DEFAULT_PLACE, hourOfDay, UiCues } from "./engine-audio-cues.ts";
import { type Bodies, forearmOf, type Holder, NO_TABLE, palmOf, poseHeld } from "../present/hand-grips.ts";
import { HeldArt } from "../present/held-art.ts";
import { GARAGE_DOOR_STYLE } from "../world/openworld/garage-bay.ts";
import { headstoneStyle } from "../world/openworld/graveyard.ts";
import { blowOf, HELD, heldItem } from "../world/openworld/held-items.ts";
import { EFFECT } from "../present/effect-synth.ts";
import type { HeldPose } from "../present/ragdoll-props.ts";
import { ShotFx } from "../present/shot-fx.ts";
import { wheelEyes } from "../present/seated-drivers.ts";
import { gunModel } from "../present/weapon-models.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { MAT, MATERIALS } from "../kernel/material-ids.ts";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { IMPACT_LIGHT_REACH, IMPACT_LIGHT_S } from "./engine-core.ts";
import { HandGuns } from "./engine-hand-gun.ts";
import type { RacePhase } from "../match/types.ts";
import { COUNTDOWN } from "../match/session.ts";
import { GOLF_BALLS } from "./openworld-golf.ts";
import { CRACKS } from "./openworld-panes.ts";
import { blankCarPick, type CarPick, forceOf } from "./openworld-struck.ts";
import { scratchStateOf } from "../present/paint-scratch.ts";
import { CRACK_CENTRE, crackSpot } from "../vehicle/car-core.ts";
import { REST_POSITION } from "../vehicle/car-detail-map.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { OpenWorldLoads } from "./openworld-loads.ts";
import { HAND } from "../net/act-codec.ts";
import { DROPPED_OVER, RemoteHands } from "./engine-remote-hands.ts";
import { BY_HAND, OpenWorldThings } from "./openworld-things.ts";
import { RemoteGuns } from "./engine-remote-guns.ts";
import type { DollPick, LyingThing } from "./engine-openworld.ts";
import { FX_REACH } from "../present/witness.ts";
import { RagdollSystem } from "../present/engine-ragdoll.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { VIP_LOOK } from "../present/dummy-dress.ts";
import { FIGURE_TIME, figureFrame, presentedRate } from "../present/dummy-jiggle.ts";
import { OnFootDirector } from "./engine-onfoot.ts";
import { OpenWorldDirector } from "./engine-openworld.ts";
import { AirWaves } from "./engine-openworld-air.ts";
import { StreetVoices } from "./engine-openworld-voices.ts";
import { RadioCaption } from "./engine-openworld-radio.ts";
import { OpenWorldActs } from "./engine-openworld-acts.ts";
import type { ActorPlace } from "./engine-openworld-law.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import type { CarRadios } from "./engine-openworld-radios.ts";
import { OpenWorldSeats } from "./engine-openworld-seats.ts";
import type { CityWheel } from "./engine-openworld-takeover.ts";
import { gunAt } from "./engine-onfoot-arms.ts";
import { exitSide } from "./onfoot-doors.ts";
import { SeatRiders } from "../present/seat-riders.ts";
import { SeatTable } from "../scenes/seat-table.ts";
import { RayNearest } from "./ray-nearest.ts";
import { type AutoOrbit, autoOrbitOf } from "./engine-openworld-auto.ts";
import { CityCine } from "./engine-city-cine.ts";
import { ChaseSolids } from "../present/chase-solids.ts";
import { KERB_BESIDE, SIGHT_RADIUS, STORE_AT } from "../ai/openworld-traffic/traffic-constants.ts";
import { carriesWreck } from "../net/car-pose.ts";
import { CarDamage } from "./car-damage.ts";
import { trafficPaintCode, trafficPaintOf } from "../ai/openworld-traffic/traffic-look.ts";
import { TrafficLightArt } from "../present/traffic-lights.ts";
import { nameDoors, wearCarLook } from "../present/car-look.ts";
import { TrafficDress } from "./traffic-dress.ts";
import { LitterArt } from "../present/litter-art.ts";
import { RollerDoor, ServiceShells } from "../present/service-shells.ts";
import { RagdollBodyHost } from "./ragdoll-body-host.ts";
import { RemoteCables } from "./openworld-cables.ts";
import { BODY_POSTURE, DOING, type BodyMotion } from "../net/body-codec.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { applyCarFinish, finishForTier } from "../vehicle/car-finish.ts";
import { NO_CAR_PICK } from "../match/look-data.ts";
import { layOnGround } from "../vehicle/car-air-points.ts";
import { PREFAB } from "../world/constants.ts";
import { FRONT_TURN } from "../world/openworld/kerb-seat.ts";
import { LAYOUT, OPENWORLD_ID } from "../world/openworld/openworld-constants.ts";
import type { ChairPorts } from "./saved-spot.ts";
import { openWorldGeometry } from "../world/openworld/openworld-layout.ts";
import { buildRoadNetwork } from "../world/openworld/openworld-roads.ts";
import { TEES } from "../world/openworld/roof-range.ts";
import { CivilianArt } from "../present/civilian-art.ts";
import { CrowdSteps } from "../present/snow-steps.ts";
import { DrawnFloor } from "../present/civilian-pose.ts";
import { AnimalArt } from "../present/animal-art.ts";
import { LifeArt } from "../present/life-art.ts";
import { FacadeBays } from "../present/facade-bays.ts";
import { InteriorSet } from "../present/interiors/interior-art.ts";
import { slowRate } from "../present/audio-mix.ts";
import { CityVoice } from "../present/city-voice.ts";
import type { RoomLit } from "../present/room-people.ts";
import { ROOF_WORKS_REACH } from "../present/roof-works.ts";
import { DETAIL_SLOTS, NEAR_SLOTS } from "../present/civilian-art-constants.ts";
import { SLOTS } from "../present/ragdoll-config.ts";
import { FeedSignArt } from "../present/feed-signs/feed-sign-art.ts";
import { OpenWorldSigns } from "../present/openworld-signs.ts";
import { POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { secondsOfGameMinutes } from "../ai/civilians/civilian-clock.ts";
import { MINUTES_PER_GAME_DAY, PUNCH_LIFT, PUNCH_SPEED } from "../ai/civilians/civilian-constants.ts";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { backFrontages, homeFrontages } from "../world/openworld/openworld-facade-solids.ts";
import type { ChaseHud, CrashHudState, FootHud, LookAtHud, SpeechState } from "../hud/hud-store.ts";
import { drawCity } from "../hud/city-plan.ts";
import type { CityHud } from "../hud/city-view.ts";
import { CityMap } from "./engine-openworld-map.ts";
import type { CrowdLink } from "../net/net-ports.ts";
import { TetherDirector } from "./engine-tether.ts";
import { ownLook } from "../present/driver-look.ts";
import { throwComing } from "../present/ragdoll-trigger.ts";
import { ChaseCamera, SHAKE_DECAY_PER_S, type SpecScene } from "../present/engine-camera.ts";
import { centroid } from "../present/orbit-shots.ts";
import { blankFreeInput, sceneExtent } from "../present/free-cam.ts";
import { showcaseBounds } from "../present/showcase-far.ts";
import { MINIGAME_AIM_LEAD } from "../present/ride-cam.ts";
import { MINIGAME_MODE, THROW_BOOST } from "../scenes/minigame-constants.ts";
import type { ReleaseScale } from "../present/ragdoll-boxes.ts";
import type { Ejection } from "../vehicle/ejection.ts";
import { readFreeInput } from "./engine-free.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { armTops } from "../world/surfaces.ts";
import { thinScenery } from "../world/scenery.ts";
import { CompactorPress, JerseyBarrier, type ContactHit } from "../scenes/engine-props.ts";
import { FleetRamps } from "../scenes/fleet-ramps.ts";
import { Corkscrew } from "../scenes/corkscrew.ts";
import { TraceRecorder } from "./engine-trace.ts";
import { snapshotAiCar } from "../match/derby.ts";
import { HEAD, LampLights, lampPoolFor, STREET_REACH } from "../vehicle/lamp-lights.ts";
import { StreetLampLight } from "../vehicle/street-lamps.ts";
import { applyDrive, carRuns, COAST, idleDrive, type DriveInput } from "../vehicle/car-drive.ts";
import { applyAiDrive } from "../ai/input-fade.ts";
import { makeDerbyArena, WinnerSpot } from "../scenes/derby-arena.ts";
import { NetPlay } from "../net/net-play.ts";
import { SKINS_A_FRAME } from "../net/net-view.ts";
import { RaceDirector } from "./engine-race.ts";
import { ReelDirector } from "./engine-highlights.ts";
import { type CityMoment, cityStart, MomentLog } from "./engine-moments.ts";
import { PodiumDirector } from "./engine-podium.ts";
import { takeApart } from "../present/let-go.ts";
import { EngineWeather } from "./engine-weather.ts";
import { BEAT_S, WATCHES_ABOVE } from "./fast-time.ts";
import { CourseWeather } from "./engine-course-weather.ts";
import { DERBY_RADIUS } from "../scenes/derby-arena.ts";
import type { Placed } from "../world/placements.ts";
import { POSTS } from "../world/street-kit.ts";
import type { Track } from "../world/track.ts";
import { cityCover, courseCover, openCover, type RainCover } from "../present/rain-cover.ts";
import { PUDDLES } from "../present/puddles.ts";
import { WEATHER_CHOICES, type WeatherChoice } from "../world/openworld/weather.ts";
import { TrackArt } from "../present/track-art.ts";
import { FOUNTAIN_TIER } from "../present/fountain-plan.ts";
import { reliefForTier } from "../present/surface-relief.ts";
import { EngineGarage } from "./engine-garage.ts";
import { detTan } from "../kernel/det-tan-core.js";
import { detAtan2, detSin, detCos, hypot2 } from "../kernel/physics-core.js";
import { once, wrapPi } from "../kernel/scalar.ts";
import { DEAD_PUFF_S, LIMP_PUFF_S, PHONE_WHEEL_PUFFS, SHOT_SPARK_IMPULSE, SMOKE_PUFF_HZ, SPARK_MIN_IMPULSE } from "./constants.ts";
import { FRAME_HZ, MAX_TETHERS } from "../kernel/constants.ts";
import { firstMassContact } from "./car-contact-scan.ts";

const FIXED = 1 / FRAME_HZ;
/** A transformer that comes down: its sparks each way, how far (m) its flash lights the street, and from how far its bang is heard. */
const TRANSFORMER = { sparks: 90, reach: 26, heard: 150 } as const;
/** A quick report's picture: at most this wide (px), at this JPEG quality. */
const REPORT_PICTURE_PX = 1280;
/** What the page tells of its errors by. */
const PAGE_ERRORS = ["error", "unhandledrejection"] as const;
/** How far back (s) the capture tool reaches. */
const LAST_TEN_S = 10;
/** What a press of the capture tool sends, the replay's text to paste (empty: none) and what the player is told. */
type LastTen = { context: SubmitContext; payload: object; text: string; said: string };
const REPORT_PICTURE_QUALITY = 0.8;
/** Share of a course's drawn-only scenery (`thinScenery`) each effects tier draws: the cheap tiers a third, Low three fifths, High and above all of it. */
/** Deform LoD: sphere around a car — rest half-diagonal 2.5 m plus crumple slack and the
 *  ≈0.9 m the sun throws the roof's shadow, so an off-screen car's shadow is never stale either. */
const LOD_RADIUS = 3.5;
/** The boost's blur only runs while the game does at more than this share of real time: a second of boost would smear a whole slow-motion shot. */
const BOOST_ZOOM_RATE = 0.5;
/** The garage's roller door is in nobody's way from this far up (0 to 1): a truck's cab clears it. */
const GARAGE_DOOR_PASSES = 0.85;
/** The hook of the tow truck's arm, in its own frame (m): just past its tail with the tailgate down. */
const TOW_ARM = { y: 1.75, z: -2.75 } as const;
/** The arm keeps so much (m) between the truck's tailgate and the car, and lets the car hang so much (m) farther back. */
const TOW_ROOM = 0.15;
const TOW_PLAY = 0.2;
/** The cable runs over a roller this high (m) at the truck's tail until the car hangs near and straight behind it, and only then does the arm take it up: with so much cable (m) out or more, or a car so far off the truck's line (cosine) or farther, none of the arm, and all of it at the others. Drawn from the side by the arm's end, a dead car turned the truck over. */
const TOW_ROLLER = { y: 0.55, from: 3, to: 1.3, slant: 0.8, straight: 0.95 } as const;
/** The winch slips at this pull (N): more than a dead monster truck's tires hold, less than turns the truck over by its roller. */
const TOW_PULL = 25_000;
/** The winch draws a car at this speed (m/s) at most: the tires of a dead one take some of it, or it would not come in as fast as the cable is wound (`WIND_SPEED`). */
const TOW_DRAWS = 1.3;
/** The towing eye of any car is so high (m), at its nose or its tail. */
const TOWED_AT_Y = 0.5;
/** How far (m) a car whose body ends `tail` m behind its middle reaches back with its tailgate down, where it has one that drops. */
function tailReach({ boot }: BodyStyle, tail: number): number {
  return boot.kind === "tailgate" && boot.pivot !== undefined && boot.pivot[0] < boot.origin[0] ? Math.max(tail, boot.origin[0] - boot.pivot[0] - boot.pivot[1]) : tail;
}

/** How hard the arm turns a hooked car upright and into line behind the truck (rad/s² a radian) and takes its spin away (1/s): less, and a dead car turns over in the bends or trails sideways until the cable snaps. */
const TOW_RIGHTS = 14;
const TOW_DAMPS = 6;
/** A mouse button's bit in a pointer event's `buttons`, by its `button`: left, middle, right. */
const BUTTONS_BIT = [1, 4, 2] as const;
/** The right button up again within this long (ms) was a click, not an aim. */
const RIGHT_CLICK_MS = 250;
/** Projected sphere radius (CSS px) below which a car skins every 2nd / every 4th frame. */
const LOD_SMALL_PX = 40;
const LOD_TINY_PX = 20;
const _lodCenter = new THREE.Vector3();
const _v = new THREE.Vector3();
const _footVelocity = new THREE.Vector3();
const _actorSpot: ActorPlace = { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 };
const _strikerAt: ActorPlace = { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 };
const _actorMotion = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
const _n = new THREE.Vector3();
const _p = new THREE.Vector3();
/** Ahead of a free eye the sun's shadow box stands at most this share of its half width: the rest of it is behind the eye, for what casts into the picture. */
const SHADE_AHEAD = 0.75;
const _ownMotion: BodyMotion = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, posture: 0 };
/** The seat table of every scene but the open world: nobody sits in it. */
const NOBODY_SEATED = new SeatTable();
const _hand = new THREE.Vector3();
/** A load is this far (m) ahead of a player nothing here draws the hands of. */
const LOAD_AHEAD = 0.45;
/** A small thing within this far (m) of a spot is the one that is meant; a hand reaches one lying this far (m) from the spot before him, and between these heights (m) from his feet. */
const SAME_THING = 0.3;
const THING_REACH = 0.8;
const THING_LOW = -0.3;
const THING_HIGH = 1.35;
/** Whether somebody whose feet are at `feet` m reaches a thing `y` m up. */
const isInReach = (y: number, feet: number): boolean => y > feet + THING_LOW && y < feet + THING_HIGH;
/** The car a thing came to rest on is felt for from this far (m) over it, and this far (m) down. */
const OVER_CAR = 0.1;
const DOWN_TO_CAR = 0.5;

function ragdollsFailed(err: unknown): void {
  console.error("Crush Stream ragdoll load failed", err);
}
const _heldAt = new THREE.Matrix4();
const _thrownTo = new THREE.Matrix4();
const _holder: Holder = { yaw: 0, use: 0, left: 1, table: NO_TABLE, atBall: false };
const _lying: LyingThing = { id: 0, x: 0, y: 0, z: 0 };
const _down = new LookRay();
const _carUnder = blankCarPick();
const _gunAim = new LookRay();
const _bn = new THREE.Vector3();
const _bp = new THREE.Vector3();
/** The live cars' groups and the nearest hit for a bullet's car pick (`pickCar`): refilled each shot, so a shot allocates nothing of its own. */
const _carGroups: THREE.Object3D[] = [];
const _carHit = new RayNearest();
/** The radio's work lamp: how far (m) it lights and how bright, enough to make out who sits 4 m off in a night's rain; tuned from shots. */
const WORK_LAMP = { reach: 10, intensity: 7 } as const;
/** No cars: the showcase's set outside its scene. */
const NO_CARS: readonly DeformableCar[] = [];
const NO_PROPS: readonly Placed[] = [];
/** The rain falls this far (m) past the derby's wall. */
const ROUND_ARENA = 20;
const NO_SOLIDS: readonly Occluder[] = [];

/** Whether any car wears one of `bodies` (by service, its car; -1: none). */
function isWorn(bodies: Int32Array): boolean {
  for (let service = 0; service < bodies.length; service++) if (bodies[service]! >= 0) return true;
  return false;
}

const wallMs = (): number => performance.now();

export class CrashEngine extends EngineGarage {
  /** Resolves when `warmPrograms` is done (a failure is logged): the loop simulates and draws only after it, so play never links a program. */
  readonly ready: Promise<void>;
  /** A client draws host snapshots instead of simulating. */
  readonly net: NetPlay = new NetPlay({
    cars: () => this.live(),
    // The host's field size. Race and derby own their field (they seat peers at their next start), and a
    // client takes the host's cars without the sandbox reset.
    setCarCount: (n) => (this.race.active || this.derbyMode || this.net.client ? this.ensureCars(n) : this.setCarCount(n)),
    matchCar: (i, style, cls) => this.matchCar(i, style, cls),
    setRealism: (v) => this.setRealism(v),
    weather: () => WEATHER_CHOICES.indexOf(this.courseWeatherNow()),
    setWeather: (code) => {
      const choice = WEATHER_CHOICES[code];
      if (choice === undefined) return;
      this.hostWeather = choice;
      this.emitHud();
    },
    phase: () => this.clock.phase,
    timeScale: () => this.clock.timeScale,
    mirrorClock: (phase, timeScale) => {
      this.clock.phase = phase;
      this.clock.timeScale = timeScale;
      this.clock.targetScale = timeScale;
    },
    race: () => (this.race.active ? this.race : null),
    enterRace: (survival, lobby = false) => {
      if (this.race.active) {
        if (this.race.survival === survival && (!lobby || this.race.free)) {
          // A room hosted or joined from the solo open world takes its lobby over: the scene is the room's from here.
          if (this.sceneId === "openworld") {
            this.sceneId = "race";
            // The cars are the host's from here: a cable tied to one of the solo city's would hang on whichever stands in its place.
            if (this.net.client) this.tether.clear();
          }
          return;
        }
        this.setRace(false);
      }
      this.setRace(true, survival, lobby);
      this.emitHud();
    },
    resetLobbyCar: (i) => this.resetPeer(i),
    resetLobbyScene: () => (this.showOpenWorld ? this.resetRoom() : this.randomizeAndReset()),
    exitRace: (roomLeft = false) => {
      if (!this.race.active) return;
      if (roomLeft && this.showOpenWorld) {
        this.keepCity();
        return;
      }
      this.setRace(false);
      this.randomizeAndReset();
      this.emitHud();
    },
    startRace: () => this.raceCommand({ type: "start" }),
    setSeats: (seats) => {
      this.netSeats = seats;
      // A peer who leaves mid-match hands its car back to the AI.
      for (const i of this.derbySeated) if (!seats.has(i)) this.derbySeated.delete(i);
      if (this.race.active) this.race.setSeats(seats);
    },
    playerName: () => this.race.playerName,
    hostFit: () => this.autoFx.canHost(),
    remoteDrivable: (i) => !this.derbyMode || (this.derbySeated.has(i) && !this.derby.held(i) && this.cars[i]?.driverOut === null),
    derbyPhase: () => (!this.derbyMode ? null : !this.derby.active ? "lobby" : this.derby.winnerId == null ? "running" : "over"),
    derbyState: () => this.derbyNetState(),
    applyDerby: (s, self) => this.applyNetDerby(s, self),
    derbyLobby: (field) => this.netDerbyMatch(false, field),
    startDerby: (field) => this.netDerbyMatch(true, field),
    setVaporized: (i, on) => this.setVaporized(i, on),
    clearGen: () => this.clearGen(),
    clearScene: () => {
      this.clearLocal();
      this.race.resetProps();
    },
    playReel: (reel, startAt) => this.highlights.play(reel, startAt),
    reelPlaying: () => this.highlights.playing,
    launchEjection: (e) => {
      this.cityCine.threw(e.car);
      if (e.car !== this.awayCar() && !this.onFoot.takeEjected(e)) this.ragdolls.launch(e, this.live());
    },
    meterOf: (i) => this.meterOf(i),
    carEmpty: (i) => this.showOpenWorld && this.openWorld.canEnter(i),
    hearCarEmpty: (i, empty) => this.openWorld.hearCarEmpty(i, empty),
    carPaint: (i) => (this.showOpenWorld ? trafficPaintCode(this.trafficDress.wornBy(this.live()[i]!)) : 0),
    hearCarPaint: (i, paint) => this.hearCarPaint(i, paint),
    playerLook: () => this.playerLook(),
    wearLook: (i, look) => this.wearLook(i, look),
    dropLooks: () => this.dropLooks(),
    courseMenu: () => this.race.courseMenu(),
    crowdLink: () => this.crowdLink(),
    hearAct: (actor, act) => (this.loads.hear(actor, act) || this.remoteHands.hear(actor, act) ? 0 : this.acts.hear(actor, act)),
    seatTable: () => (this.showOpenWorld ? this.desk.table : null),
    seatsHeard: (notice, act) => this.desk.heardAnswer(notice, act),
    drivenCar: () => this.drivenCar(),
    seat: this.seat,
  });
  /** The results reel and its solo view. */
  protected readonly highlights: ReelDirector;
  /** The podium over the course (docs/PODIUM.md). */
  protected readonly podium: PodiumDirector;
  /** The open world's society and crowd (docs/OPEN_WORLD.md). */
  private readonly openWorld: OpenWorldDirector;
  /** The crash cinematic in the open world. */
  private readonly cityCine: CityCine;
  /** What every player on foot does at the host, and a guest's way to tell it (`MSG.act`). */
  private readonly acts: OpenWorldActs;
  /** The bins and boxes players carry. */
  private readonly loads: OpenWorldLoads;
  private readonly radioCaption = new RadioCaption();
  /** The spoken voices of the city (`speech`), and where the ear hears the pirate radio and the people in the street from. */
  private readonly cityVoice = new CityVoice(() => {
    if (!this.disposed) this.emitHud();
  });
  private readonly airWaves = new AirWaves({ cars: () => this.live(), driverOf: (car) => this.openWorld.driverOf(car), ownerOf: (car) => this.openWorld.radios.ownerOf(car), isOn: (car) => this.openWorld.radios.isOn(car) }, this.cityVoice);
  private readonly streetVoices = new StreetVoices(this.cityVoice);
  protected readonly cityMap: CityMap;
  /** Who sits where in the open world: the seat table and the functions that get a player in and out of a car (`MSG.seats`). */
  private readonly desk: OpenWorldSeats;
  /** The seated players as drawn (`SeatedDrivers`). */
  private readonly riders: SeatRiders;
  readonly pace = new SimPacer(true);
  private readonly blend = new PoseBlend();
  private readonly carSnow = new CarSnow(MAX_CARS);
  /** What a crashed car nobody drives rolls on: its drive's idle pedals (engine braking, the test world's IDLE). */
  private readonly wreckCoast = idleDrive();
  /** The car its player left on foot stands on its brakes, as a driver with his foot on the pedal does: no rule sees an empty seat. */
  private readonly standHold: DriveInput = { ...idleDrive(), brake: 1 };
  private readonly slice = (h: number): void => {
    const cars = this.live();
    const phases = this.world.phases;
    startLaps(phases);
    this.blend.begin(cars);
    this.fixedStep(h);
    this.elapsedSim += h;
    // The clock runs in the open world only for a cinematic, and wrecks slide there as they do without one.
    settleStep(cars, h, !this.showOpenWorld && this.clock.wallSinceImpact > 0.2);
    lap(phases, PHASE.settle);
    this.blend.end(cars);
  };
  private readonly hitFx = (contact: THREE.Vector3, normal: THREE.Vector3, impulse: number): void => {
    if (this.elapsedWall - this.sparkAt < 0.12) return;
    const heard = Math.min(56, 12 + impulse * 1.2);
    // Only a shower drawn takes the throttle: an unseen one far off must not thin out the sparks on screen.
    if (!this.witness.sees(contact, FX_REACH.debris)) {
      this.sparks.hear(contact, heard);
      return;
    }
    this.sparkAt = this.elapsedWall;
    this.sparks.poof(contact, normal, heard * this.fxDensity, heard);
    if (impulse > 6) this.debris.burst(contact, normal, Math.min(40, impulse * 1.5) * this.fxDensity, this.paintNear(contact));
  };
  /** The spark shower of a contact closing at `impulse`: two cars grinding (`fixedStep`), and a guard's shot landing on a car (`shotFx`); `seen`: drawn too, else only heard. */
  private sparkShower(contact: THREE.Vector3, normal: THREE.Vector3, impulse: number, seen: boolean): void {
    const heard = Math.min(56, 18 + impulse * 0.8);
    if (seen) this.sparks.poof(contact, normal, heard * this.fxDensity, heard);
    else this.sparks.hear(contact, heard);
  }
  /** A guard's shot landed on a car at `contact`: one shower a hit, on no throttle of its own (a car scraping at that moment must not swallow it), drawn where the camera sees it and heard wherever it lands. */
  private readonly shotFx = (contact: THREE.Vector3, normal: THREE.Vector3): void => {
    this.sparkShower(contact, normal, SHOT_SPARK_IMPULSE, this.witness.sees(contact, FX_REACH.sparks));
  };
  /** The sounds of the effects the game makes (sparks, strokes, crush, parts, springs, bodies): read once a frame with audio on. */
  private audioEffects!: AudioEffects;
  /** The player's muzzle flash and tracers (the guards have their own in `People`). */
  private readonly playerShots = new ShotFx(1);
  /** Whether the garage's roller door is solid now. */
  private garageDoorStands = true;
  /** What the player holds out in his right hand while a gun or the hook's launcher is the weapon in hand: one mesh that wears that weapon's model (`HandGuns.model`), coloured per vertex. */
  private readonly handGun = new THREE.Mesh(gunModel("pistol").geometry, tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 }), MAT.GUN_STEEL));
  /** The one source of the held gun's mesh and lengths per weapon (`HandGuns`). */
  private readonly handGuns = new HandGuns(this.handGun, this.playerShots.muzzles);
  /** Every small thing in a hand or lying where one let go of it, as drawn; and those let go of, as they move. */
  private readonly heldArt = new HeldArt();
  private readonly things = new OpenWorldThings({
    thrownAt: (actor, ray, range) => this.openWorld.thrownAt(actor, ray, range),
    sightClear: (x, y, z, dx, dy, dz, length, radius) => this.ragdolls.sightClear(x, y, z, dx, dy, dz, length, radius),
    lies: (id, x, y, z) => this.openWorld.littered(id, x, y, z),
    gone: (x, z) => this.openWorld.unlittered(x, z),
    cityHas: (x, z) => this.openWorld.litterAt(x, z, SAME_THING, _lying),
    carUnder: (x, y, z) => this.carUnder(x, y, z),
    carAt: (car) => this.live()[car]?.group.position ?? null,
    sounds: () => this.audioEffects,
  });
  /** What the other players hold, throw and put down. */
  private readonly remoteHands: RemoteHands = new RemoteHands({
    pose: (car, id, out) => {
      this.openWorld.playerDoings?.facesInto(car, _holder);
      _holder.use = this.openWorld.playerArms?.poses.use[car] ?? 0;
      _holder.left = 1;
      _holder.atBall = false;
      return poseHeld(this.bodiesOf(car), this.rowOf(car), id, _holder, out);
    },
    hold: (car, id, use) => this.ragdolls.walkers[this.openWorld.playerSlot(car)]?.holds(id, use),
    thrown: (car, id, from, v) => this.things.fly(car, id, from, v),
    stood: (car, id, from, to) => this.things.stand(car, id, from, to),
    taken: (at) => this.takeThing(at),
    golfed: (car, from, v) => this.openWorld.golfBall(car, from, v),
    golfTee: (torso, out) => this.openWorld.teeNear(torso.x, torso.y - TORSO_ABOVE_FEET, torso.z, out) >= 0,
    guest: () => this.net.client,
    sendAct: (kind, arg, eye, dir) => this.net.sendAct(kind, arg, eye, dir),
    now: () => performance.now() / 1000,
  });
  /** The guns in the other players' hands, and their shots' flashes and tracers. */
  private readonly remoteGuns = new RemoteGuns(
    this.handGun.material,
    (car, id, hand, forearm) => this.bodyHand(car, id, hand, forearm),
    (weapon) => {
      if (this.isHeard) this.audio.shot(weapon);
    },
  );
  /** A gun was posed in the player's hand this frame: its muzzle is where a shot leaves from. */
  private gunPosed = false;
  /** The drive frame that was just drawn is the first-person one: the audio hears the followed car from its cabin only then (not on foot, spectating or in a reel). */
  private cabinEye = false;

  /** What this device is (`deviceClass`), decided once from the GL context, the pointer and the user agent. */
  protected readonly deviceClass: DeviceClass;

  /** The engine on the renderer `asked`, or on WebGL where the browser cannot (`openWebGpu`) or `refused` already says why not. */
  static async open(canvas: HTMLCanvasElement, hudStore: HudStore, veil: HTMLElement, asked: RendererKind, refused: string | null): Promise<CrashEngine> {
    const opened = asked === RENDERER.webgpu && refused === null ? await openWebGpu(canvas) : refused;
    if (opened === null || typeof opened === "string") return new CrashEngine(canvas, hudStore, veil, null, opened);
    try {
      return new CrashEngine(canvas, hudStore, veil, opened);
    } catch (err) {
      void opened.dispose();
      throw err;
    }
  }

  /** `listener` is told when the WebGPU device is lost; the page then builds the engine again on a new canvas (a WebGL context comes back by itself: `onContextRestored`). */
  onDeviceLost(listener: (loss: DeviceLoss) => void): void {
    this.webgpu?.onLost(listener);
  }

  /** `webgpu`: the booted WebGPU renderer (`openWebGpu`), when the page asked for it and got it; null draws with WebGL as the game always has, `refused` saying why WebGPU cannot. */
  constructor(canvas: HTMLCanvasElement, hudStore: HudStore, veil: HTMLElement, webgpu: WebGpuBoot | null = null, refused: string | null = null) {
    super();
    this.canvas = canvas;
    this.veil = veil;
    this.hudStore = hudStore;
    this.webgpu = webgpu;
    this.rendererPick = webgpu !== null ? RENDERER.webgpu : RENDERER.webgl;
    this.webgpuRefused = refused ?? (webgpu !== null || hasWebGpu() ? null : WEBGPU_REFUSED.absent);
    this.clock.reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.lab.load(LAB_PRESET.cards);
    this.lab.fx = this.hitFx;

    const watchUploads = (gl: WebGL2RenderingContext): void => checkUploads(gl, () => ({ scene: this.scene, tier: this.cine.tier }));
    this.renderer = webgpu !== null ? webgpu.renderer : makeRenderer(canvas, uploadCheckAsked(window.location.search) ? watchUploads : undefined);
    this.glOrNull = glRendererOf(this.renderer);
    const gpuName = webgpu !== null ? webgpu.adapterName : gpuRenderer(this.glRenderer.getContext());
    const kind = pageDeviceClass(gpuName);
    this.deviceClass = kind;
    const desktop = kind === "desktop";
    FIGURE_TIME.sways = desktop;

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 180);
    this.view = new ChaseCamera(this.camera, canvas, this.seat, this.pad.state, this.clock.reduceMotion, {
      at: (x, y) => this.carAt(x, y),
      choose: (car) => this.watchCar(car),
    });

    this.scene.background = new THREE.Color(0x12141a);
    this.scene.fog = new THREE.FogExp2(0x12141a, 0.008);
    const env = this.attachStudioEnv();

    this.buildWorld();
    this.view.posts = this.poles;
    this.arena = makeDerbyArena(this.derbyGround);
    this.scene.add(this.arena);
    this.winnerSpot = new WinnerSpot(this.scene, makePoolTexture());
    this.barrier = new JerseyBarrier(this.scene, makeJerseyBarrier());
    this.ramps = new FleetRamps(this.scene);
    this.corkscrew = new Corkscrew(this.scene);
    this.press = new CompactorPress(this.scene, this.compactor.face);
    this.pistonBank = new PistonBank(this.scene, this.pistons);
    this.doorRam = new DoorRam(this.scene);

    this.glassDots = new GlassDotSystem(this.scene);
    this.ensureCars(INITIAL_HUD.carCount);
    this.scene.add(this.wheels.group, ...this.lampBatch.meshes, ...this.partBatch.meshes, this.partBatch.looseWarm, this.seated.mesh, this.coverBatch.group);
    this.scene.add(this.fadeDoors.mesh);
    // Under the wheel shadow prisms, shown to the shadow pass alone: the casters cost no camera-pass draw.
    this.wheels.meshes.at(-1)!.add(...this.partBatch.casters);
    const driverLook = (car: number) => this.ragdolls.carDriverLook(car);
    const uniform = (car: number, cop: boolean) => this.ragdolls.uniformOn(car, cop);
    // After the renderer's scene matrix update, before culling/upload: every render path draws current wheels, lamps, parts and seated drivers.
    this.scene.onBeforeRender = (_renderer, _scene, camera) => {
      // WebGPU's shadow pass is a render of the scene inside the main one (WebGL's never comes here): what it draws was synced as the main one began.
      if (camera === this.sun.shadow.camera) {
        lapPart(PART.main);
        return;
      }
      lapPart(PART.matrices);
      const drawn = this.drawnCars();
      this.wheels.sync(drawn, this.glOrNull, this.cine.post.motionFrame);
      this.lampBatch.night = this.stage.night;
      this.lampBatch.sync(drawn, this.cine.post.motionFrame);
      this.partBatch.sync(drawn, this.cine.post.motionFrame);
      // In the garage the standing dummy beside the car is the driver, and the showcase's cars show their empty cabins: no one sits in the car there. A car its player left on foot has nobody in it either.
      this.seated.bearings = this.showOpenWorld ? this.openWorld.seatsShotAt : null;
      this.seated.sync(this.showGarage || this.showShowcase ? [] : drawn, driverLook, uniform, this.awayCar(), this.parkedEmpty, this.riders, this.showOpenWorld ? this.openWorld.people : null, this.camera.position);
      this.coverBatch.sync(drawn);
      lapPart(PART.batches);
    };
    this.scene.onAfterRender = (_renderer, _scene, camera) => {
      if (camera === this.sun.shadow.camera) lapPart(PART.shadow);
    };

    this.debris = new DebrisSystem(this.scene);
    this.sparks = new SparkSystem(this.scene);
    this.fountains = new Fountains(this.scene, this.webgpu !== null);
    this.smoke = new TireSmokeSystem(this.scene);
    this.ragdolls = new RagdollSystem(this.scene, (i) => this.onThrow(i), (at, frame, inherit) => this.onExit(at, frame, inherit));
    this.ragdolls.poles = this.poles;
    this.ragdolls.lookOf = (car) => this.looks.of(this.driverActor(car), this.ownCar());
    this.ragdolls.cityLook = (car) => (this.showOpenWorld ? this.openWorld.driverLook(car) : null);
    this.ragdolls.actorLookOf = (actor) => this.looks.of(actor, this.ownCar());
    this.riders = new SeatRiders((actor) => this.ragdolls.riderLook(actor));
    this.lab.dolls = this.ragdolls;
    this.ragdolls.onPartHit = (car, part, energy, push) => {
      if (this.isRecorded) this.race.recorder.partHit(car, part, energy, push.x, push.y, push.z);
    };
    this.onFoot = new OnFootDirector({
      ragdolls: this.ragdolls,
      seat: this.seat,
      view: this.view,
      camera: this.camera,
      keys: this.keys,
      pad: this.pad.state,
      touch: this.pad.touch,
      cars: () => this.live(),
      available: () => this.onFootOffered(),
      racing: () => this.race.active,
      companyLine: (car) => this.openWorld.companyLine(car, this.isThreat(this.ownCar())),
      canBreakOut: () => this.openWorld.canBreakOut(),
      arrestedFor: () => this.openWorld.arrestedFor(),
      blackOut: () => this.blackout.request(true),
      isRoomBuilt: (x, z) => this.openWorld.isRoomBuilt(x, z),
      breakOut: () => (this.net.client ? this.desk.askBreakOut() : this.openWorld.breakOut(this.ownCar())),
      look: () => ownLook(this.looks.mine.person),
      sight: () => this.chaseSight(true),
      openWorld: () => this.showOpenWorld,
      runsCars: () => !this.net.client,
      guest: () => this.net.client,
      bodyHost: this.bodyHost,
      freshCarNear: (index, x, z, facing) => {
        this.openWorld.giveGrace(this.ownCar());
        return this.race.placeNear(index, x, z, facing);
      },
      respawn: () => this.respawnAtSpawn(),
      adopt: (index) => {
        if (this.race.adoptCar(index)) this.adoptedCar = index;
      },
      drivenCar: () => this.drivenCar(),
      desk: () => (this.showOpenWorld ? this.desk : null),
      sitDown: (seat) => this.riders.sitDown(this.ownCar(), seat),
      mouseCaptured: () => this.mouseLook.on,
      captureMouse: (on) => {
        if (!on) this.mouseLook.exit();
        else if (!this.mouseLook.on) this.toggleMouseLook();
      },
      strikeWay: (dirX, dirZ, look, out) => {
        if (!this.actorPlace(this.ownCar(), _strikerAt)) return;
        this.openWorld.strikeWay(this.ownCar(), _strikerAt.x, _strikerAt.y - TORSO_ABOVE_FEET, _strikerAt.z, dirX, dirZ, look, blowOf(this.onFoot.hands.held).reach, out);
      },
      punchLanded: (dirX, dirZ, rise) => this.acts.punchLanded(dirX, dirZ, rise),
      aimRay: (centre, out) => this.aimRay(centre, out),
      shootRay: (aim, gun) => this.acts.shootLocal(aim, gun),
      shotFired: (ray, far) => this.shotFired(ray, far),
      hook: () => this.tether.fire(),
      props: () => this.race.props,
      propKnocked: (index) => this.race.propKnocked(index),
      people: () => this.openWorld,
      takeProp: (index) => this.loads.take(index),
      loadLeft: (index, how, at, yaw, v) => this.loads.left(index, how, at, yaw, v),
      ownCar: () => this.ownCar(),
      askLoad: (index) => this.loads.ask(index),
      givenLoad: () => this.loads.given(),
      giveBackLoad: () => this.loads.giveBack(),
      loadTaken: (index) => this.loads.taken(index),
      palm: (id, out) => {
        const figure = this.onFoot.interact.figure();
        if (figure === null || !palmOf(this.openWorld.playerFigures, this.ownCar(), id, figure.yaw, out)) palmOf(this.ragdolls.pickMesh, WALKER_SLOT, id, this.ragdolls.walker.facing, out);
      },
      thingThrown: (id, from, v) => {
        this.things.fly(this.ownCar(), id, from, v);
        this.remoteHands.tell(HAND.throws, id, from, v);
        if (v.lengthSq() === 0) {
          this.handAt(from.x, from.y + DROPPED_OVER, from.z);
          return;
        }
        this.openWorld.sipMade();
        this.handAt(from.x + v.x, from.y + v.y, from.z + v.z);
      },
      thingStood: (id, from, to) => {
        this.things.stand(this.ownCar(), id, from, to);
        this.remoteHands.tell(HAND.stands, id, to);
        this.handAt(to.x, to.y, to.z);
      },
      thingTaken: (at) => {
        this.takeThing(at);
        this.things.knocks(this.onFoot.hands.held, BY_HAND, at.x, at.y, at.z);
        this.remoteHands.tell(HAND.takes, this.onFoot.hands.held, at);
        this.handAt(at.x, at.y, at.z);
      },
      lyingNear: (x, z, feet, out) => this.lyingNear(x, z, feet, out),
      swings: () => {
        if (this.ragdolls.walkerTorso(_p)) this.audioEffects.cityEffect(EFFECT.whoosh, 1, _p.x, _p.y, _p.z);
      },
      lieNear: (x, feet, z, ball) => this.openWorld.lieNear(x, feet, z, ball),
      layBall: (lie) => this.openWorld.layBall(lie),
      lieWords: (lie) => this.openWorld.lieWords(lie),
      golfScore: () => this.openWorld.golfScore,
      putted: (lie, dirX, dirZ, strength) => this.openWorld.putt(lie, dirX, dirZ, strength),
      isOnRange: (x, feet, z) => this.openWorld.isOnRange(x, feet, z),
      driven: (from, v) => {
        this.openWorld.golfBall(this.ownCar(), from, v);
        this.remoteHands.tell(HAND.drives, HELD.golfClub, from, v);
        this.openWorld.sipMade();
        this.handAt(from.x + v.x, from.y + v.y, from.z + v.z);
      },
      sipped: () => {
        this.openWorld.sipMade();
        const { x, y, z } = this.camera.position;
        this.audioEffects.cityEffect(heldItem(this.onFoot.hands.held).use === "eat" ? EFFECT.bite : EFFECT.sip, 1, x, y, z);
      },
      changed: () => this.emitHud(),
    });
    this.view.click = () => {
      if (!this.onFoot.armed() || this.watchesOthers) return false;
      this.onFoot.arms.press();
      this.takeInHand();
      this.onFoot.arms.release();
      return true;
    };
    this.view.scroll = (px) => this.onFootOffered() && !this.watchesOthers && this.onFoot.arms.scroll(px);
    this.tether = new TetherDirector({
      tethers: this.world.tethers,
      camera: this.camera,
      scene: this.scene,
      ropes: this.ragdolls,
      movers: () => [this.wheels.group, ...this.lampBatch.meshes, ...this.partBatch.meshes, this.partBatch.looseWarm, this.coverBatch.group, ...this.balls.map((ball) => ball.mesh)],
      cars: () => this.live(),
      playerCar: () => -1,
      offered: () => this.tetherOffered(),
      chase: () => false,
      afoot: () => this.onFoot.afootInOpenWorld,
      self: () => WALKER_SLOT,
      actor: () => this.ownCar(),
      actorSlot: (actor) => this.openWorld.playerSlot(actor),
      actorAfoot: (actor) => this.openWorld.playerPlace(actor, _actorSpot),
      actorHere: (actor) => this.netSeats.has(actor),
      guest: () => this.net.client,
      hostHolds: () => this.openWorld.hookHeld(),
      hostHoldAt: (out) => this.openWorld.hookHeldAt(out),
      hostCables: () => this.openWorld.hookCount(),
      sendAct: (kind, arg, eye, dir, name) => this.net.sendAct(kind, arg, eye, dir, name),
      nameHook: (civilian, slot, x, y, z, out) => this.openWorld.nameHook(civilian, slot, x, y, z, out),
      personMet: (ray, reach, out, remote) => this.openWorld.hookMet(ray, reach, out, remote),
      standPerson: (civilian, eyeX, eyeZ, actor) => this.openWorld.hookBody(civilian, eyeX, eyeZ, actor),
      holdDoll: (slot) => this.openWorld.hookPin(slot),
      propTied: (index) => this.race.hookProp(index),
    });
    this.scene.add(this.tether.art.group);
    this.scene.add(this.remoteCables.art.group);
    this.cine = new Cinematics(this.renderer, this.scene, this.view, { sparks: this.sparks, fountains: this.fountains.jets, witness: this.witness }, MAX_CARS, this.clock.reduceMotion, () => this.queuePaintWarm(), webgpu);
    this.cine.crash.bodies = this.ragdolls;
    // `?fx=off|minimal|low|high|ultra` picks the tier for the session (bench A/B); the auto tier otherwise. Ultra loads after boot (below).
    const fxParam = FX_TIERS.find((t) => t === new URLSearchParams(window.location.search).get(SETTING_KEY.fx));
    if (!desktop) this.cine.tyreSmoke.room = PHONE_WHEEL_PUFFS;
    this.cine.marks.phone = !desktop;
    this.cine.post.phone = !desktop;
    this.stage.phone = !desktop;
    // `?sunedge=0` keeps desktop High's plain sun shadow edge for the session (bench A/B).
    this.stage.hardSun = new URLSearchParams(window.location.search).get(SUN_EDGE_QUERY) === "0";
    setReliefDevice(desktop);
    this.cine.setTier(fxParam === "ultra" ? "high" : (fxParam ?? INITIAL_HUD.fxTier));
    // `?sky=0|1|auto|on|off` pins the Sky setting for the session (bench A/B).
    const skyParam = new URLSearchParams(window.location.search).get(SETTING_KEY.sky);
    this.stage.setSky(skyParam === "0" ? "off" : skyParam === "1" ? "on" : (SKY_MODES.find((m) => m === skyParam) ?? INITIAL_HUD.sky));
    this.stage.setProceduralSky(INITIAL_HUD.proceduralSky);
    this.autoFx = new AutoFx(kind !== "software", fxParam === undefined, desktop);
    // A phone starts on the nearer rung (a ~20 px car loses nothing the eye can use); the governor walks either way from the first match.
    this.detailGov = new DetailGovernor(desktop ? 0 : PHONE_LEVEL);
    this.detail.setLevel(this.detailGov.level);
    this.quality = new PlayerQuality({ renderer: this.renderer, camera: this.camera, scene: this.scene, stage: this.stage, detail: this.detail, post: this.cine.post, upscales: webgpu !== null }, window.devicePixelRatio || 1);
    // `?draw=`, `?scale=`, `?shadow=` pin those knobs for the session (bench A/B); the HUD's pick still wins.
    const query = new URLSearchParams(window.location.search);
    this.quality.pinFromPage(knobValue(DRAW_DISTANCES, query.get(QUALITY_QUERY.draw)), knobValue(RENDER_SCALES, query.get(QUALITY_QUERY.scale)), knobValue(SHADOW_QUALITIES, query.get(QUALITY_QUERY.shadow)));
    this.audio = new GameAudio(this.camera, desktop, this.cine.marks.wheels);
    this.pushVolumes();
    this.audioFeed = new AudioFeed(
      {
        hit: (e) => this.audio.hit(e),
        scrape: (e) => this.audio.scrape(e),
      },
      () => this.live(),
    );
    this.audioEffects = new AudioEffects(
      {
        effect: (e) => this.audio.effect(e),
        hit: (e) => this.audio.hit(e),
        scrape: (e) => this.audio.scrape(e),
      },
      {
        eye: () => (this.isHeard && this.showOpenWorld && !this.highlights.playing ? this.camera.matrixWorld.elements : null),
        wallBetween: (ax, ay, az, bx, by, bz) => this.openWorld.wallBetween(ax, ay, az, bx, by, bz),
      },
    );
    this.uiCues = new UiCues((name) => this.uiSound(name));
    this.trace = new TraceRecorder({
      barrier: this.barrier,
      balls: this.balls,
      sparks: this.sparks,
      smoke: this.smoke,
      debris: this.debris,
      ragdolls: this.ragdolls,
    });
    this.impactLight = new THREE.PointLight(0xffc27a, 0, IMPACT_LIGHT_REACH, 2);
    this.scene.add(this.impactLight);
    this.scene.add(this.playerShots.group, this.handGun, this.heldArt.group);
    this.scene.add(this.remoteGuns.group);
    this.handGun.visible = false;
    if (this.webgpu !== null) this.scene.add(new StreetLampLight());
    // Four body lamps per car plus at most one lit siren (the ambulance two); a phone links the lean pool (`lampPoolFor`). Fixed here, before the programs
    // link: a light-count change relinks every lit shader.
    this.lampLights = new LampLights(this.scene, MAX_CARS * 5 + 1, lampPoolFor(desktop, new URLSearchParams(window.location.search).get("lamps")), this.webgpu !== null);
    this.lampLights.middleTile = desktop;
    groundMaterial(this.lampLights.pools.material as THREE.Material, GROUND_LEVEL.decal);
    this.lampLights.pools.renderOrder = levelOrder(GROUND_LEVEL.decal);
    this.race = this.makeRace();
    this.race.keepsLast = this.showLastTen;
    this.race.drivers = (car) => this.driverActor(car);
    this.highlights = this.makeHighlights();
    this.podium = this.makePodium();
    this.weatherArt = new EngineWeather({ scene: this.scene, stage: this.stage, camera: this.camera, view: this.quality.view, gpu: this.webgpu !== null, placed: () => (this.race.active ? this.race.props : NO_PROPS), queueWarm: () => this.queueWarm(), thunder: (distance) => void (this.isHeard && this.audio.thunder(distance)), followPosts: (told) => this.race.followPosts(told), reduceMotion: () => this.clock.reduceMotion });
    this.openWorld = this.makeOpenWorld();
    const lots = layOutLots();
    this.cityMap = new CityMap({
      plan: once(() => drawCity(lots)),
      crowd: () => (this.showOpenWorld ? this.openWorld.city : null),
      camera: this.camera,
      self: () => this.ownCar(),
      nameOf: (actor) => (this.race.racers[actor]?.kind === "remote" ? this.race.racers[actor]!.name : null),
      spotOf: (actor, out) => this.playerSpot(actor, out),
      eyeOf: (out) => this.eyeSpot(out),
    });
    this.cityCine = this.makeCityCine();
    this.desk = new OpenWorldSeats({
      cars: () => this.live(),
      poles: () => this.poles,
      place: (actor, out) => this.actorPlace(actor, out),
      active: () => this.showOpenWorld,
      peer: (actor) => this.netSeats.has(actor),
      self: () => this.ownCar(),
      guest: () => this.net.client,
      canTake: (car) => this.canTakeCar(car),
      cityMask: (car) => (this.showOpenWorld ? this.openWorld.people.takenMask(car) : 0),
      spare: (x, z, kept) => this.openWorld.spareCar(x, z, kept),
      taken: (car) => this.openWorld.adopt(car),
      city: this.cityWheel(),
      gas: () => this.seat.intent.gas,
      now: () => performance.now() / 1000,
      sendAct: (kind, arg, eye, dir) => this.net.sendAct(kind, arg, eye, dir),
      lastAct: () => this.net.lastAct,
    });
    this.acts = new OpenWorldActs(
      {
        actorPlace: (actor, out) => this.actorPlace(actor, out),
        holds: (actor) => (actor === this.ownCar() ? this.onFoot.hands.held : this.openWorld.playerHolds(actor)),
        now: () => performance.now() / 1000,
        self: () => this.ownCar(),
        guest: () => this.net.client,
        face: (dx, dz) => this.onFoot.steer.faceToward(dx, dz),
        layGun: (x, y, z, out) => this.layGun(x, y, z, out),
        sendAct: (kind, arg, eye, dir, name) => this.net.sendAct(kind, arg, eye, dir, name),
        seatedCar: (actor) => this.desk.table.carOf(actor),
        getIn: (actor, car) => this.desk.getIn(actor, car),
        getOut: (actor, door) => this.desk.getOut(actor, door),
        breakOut: (actor) => this.openWorld.breakOut(actor),
        hookFire: (actor, ray, sawPerson) => void this.tether.fireFor(actor, ray, sawPerson),
        hookCut: (actor, heldOnly) => (heldOnly ? void this.tether.letGoFor(actor) : this.tether.cutFor(actor)),
        hookReel: (actor, on) => this.tether.reelFor(actor, on),
      },
      this.openWorld,
    );
    this.loads = new OpenWorldLoads({
      ragdolls: this.ragdolls,
      race: this.race,
      guest: () => this.net.client,
      own: () => this.ownCar(),
      ownCarry: () => this.onFoot.hands.load.index,
      actorPlace: (actor, out) => this.actorPlace(actor, out),
      upright: (car) => {
        const arms = this.openWorld.playerArms;
        return arms !== null && arms.armsSeen[car] === 1 && arms.armsPlace[car]!.posture === BODY_POSTURE.stand;
      },
      handsOf: (car, out, id) => this.playerLoadHands(car, out, id),
      yawOf: (car) => (car === this.ownCar() ? this.ragdolls.walker.facing : (this.openWorld.playerDoings?.yawOf(car) ?? 0)),
      slotOf: (car) => (car === this.ownCar() ? WALKER_SLOT : this.openWorld.playerSlot(car)),
      holdLoad: (slot, held, id) => this.ragdolls.walkers[slot]?.holds(held ? id : HELD.none, 0),
      wallBetween: (ax, ay, az, bx, by, bz) => this.openWorld.wallBetween(ax, ay, az, bx, by, bz),
      sendAct: (kind, arg, eye, dir, name) => this.net.sendAct(kind, arg, eye, dir, name),
    });
    this.startOpenWorld(buildOpenWorldMap(lots));

    this.resize();
    this.cacheCanvasRect();
    this.resizeObs = new ResizeObserver(() => {
      this.resize();
      this.cacheCanvasRect();
    });
    this.resizeObs.observe(canvas.parentElement ?? canvas);

    for (const error of PAGE_ERRORS) window.addEventListener(error, this.onPageError);
    window.addEventListener("keydown", this.onKey);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    // three calls preventDefault on webglcontextlost (so the browser may restore) and rebuilds its own state on restore; the rest is ours.
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    this.pad.attach(() => this.emitHud());
    this.view.attach();
    canvas.addEventListener("pointerdown", this.onArmsDown);
    canvas.addEventListener("pointermove", this.onArmsChord);
    canvas.addEventListener("pointerup", this.onArmsUp);
    canvas.addEventListener("pointercancel", this.onArmsUp);
    canvas.addEventListener("contextmenu", this.onArmsMenu);
    try {
      // Applies the page's `#` as this first reset, so the first run already uses it.
      this.attachShare();
    } catch (err) {
      console.error("first reset failed", err);
      // The window listeners above would keep calling into a half-built engine nobody can dispose.
      this.dispose();
      throw err;
    }
    // Before the warm-up builds the city, whose size goes by it: `?fx=ultra` itself is set after it.
    if (fxParam === "ultra") this.ultraWanted = true;
    (window as unknown as { __crush?: CrashEngine }).__crush = this;
    this.emitHud();
    this.ready = this.warmPrograms(env)
      .catch((err: unknown) => console.error("Crush Stream program warm-up failed", err))
      .then(async () => {
        // Another renderer picked during the warm-up: a worker opened now would have nobody to stop it.
        if (this.disposed) return;
        this.warming = false;
        if (fxParam === "ultra") this.setFxTier("ultra");
        // Only a throw needs Rapier, so boot never waits for it: it loads in the background from here, and a car disabled before
        // it is in simply throws nobody (`EjectionWatch` only judges edges it saw). Its purse pool joins the scene then: warm it.
        if (this.webgpu === null) this.ragdolls.preload().then(() => this.queueWarm(), ragdollsFailed);
        else await this.openBehindBlack();
      });
  }

  protected override async layOut(): Promise<void> {
    if (this.webgpu !== null) {
      try {
        await this.ragdolls.preload();
      } catch (err) {
        ragdollsFailed(err);
      }
      if (this.disposed) return;
      this.sceneFade.cover();
    }
    this.layingOut = this.skipDraw = true;
    try {
      // No time passes in it.
      this.frame(this.last);
    } finally {
      this.layingOut = this.skipDraw = false;
    }
    this.aimMirror();
  }

  /** WebGPU: the street for paint, chrome, glass and wet ground, where the tier mirrors it. A phone's High keeps the sky alone: the mirror's quarter of a millisecond is a desktop's. */
  private aimMirror(): void {
    const { tier } = this.cine;
    const shown = tier === "ultra" || (tier === "high" && !this.stage.phone);
    this.webgpu?.mirror.aim(this.reflections ? this.race.courseGroup : null, this.mirrorFocus(), shown);
  }

  /** The ground under what the shot shows: a street mirrored from anywhere else, as from the parked car of a player on foot, shows houses that do not stand there. Null: a reel between two clips. */
  private mirrorFocus(): THREE.Vector3 | null {
    if (this.highlights.playing) return this.watchedCar()?.group.position ?? null;
    const { x, y, z } = this.shadeFocus();
    const floor = activeGround().heightAt(x, z, y);
    return _p.set(x, floor === NO_FLOOR ? y : floor, z);
  }

  /** The open world's dummies' world as the bodies see it, shared by the bodies and the walker's host drag. */
  private readonly bodyHost = new RagdollBodyHost(() => this.ragdolls);
  /** The host's hook's cables as a guest draws them (`MSG.bodies`): empty on the host and in every scene but a room of the open world. */
  private readonly remoteCables = new RemoteCables();

  /** A car of the open world that nobody has, or whose player is on foot, has nobody in it (`SeatedDrivers.sync`). */
  private readonly parkedEmpty = (id: number): boolean => this.openWorld.carIsEmpty(id) || this.openWorld.playerAway(id);

  /** The weather, drawn and heard. */
  private readonly weatherArt: EngineWeather;
  /** The host's pick as this guest was last told it, kept beside his own (`weather`). */
  private hostWeather: WeatherChoice = "auto";
  private readonly courseWeather = new CourseWeather({
    draw: (now) => this.weatherArt.draw(now, () => this.coverOf(this.derbyMode ? null : this.race.course)),
    clear: () => this.weatherArt.clear(),
    strike: (stroke) => this.weatherArt.strike(stroke),
    turned: (choice) => this.race.recorder.weatherTurned(choice),
  });

  private makeOpenWorld(): OpenWorldDirector {
    const eyes = [this.camera];
    const playerCars: DeformableCar[] = [];
    const walkerStand = { group: { position: new THREE.Vector3() } };
    return new OpenWorldDirector({
      inOpenWorld: () => this.showOpenWorld,
      isClient: () => this.net.client,
      inRoom: () => this.net.inRoom,
      seed: () => this.sceneSeed,
      mindsAuto: () => this.mindsAuto(),
      tier: () => (this.deviceClass !== "desktop" ? POPULATION_TIER.phone : this.cine.tier === "ultra" || this.ultraWanted ? POPULATION_TIER.ultra : POPULATION_TIER.desktop),
      cars: () => this.live(),
      peerName: (carIndex) => (this.race.racers[carIndex]?.kind === "remote" ? this.race.racers[carIndex]!.name : null),
      ownCar: () => this.live()[this.drivenCar()] ?? null,
      foot: (out) => {
        if (!this.ragdolls.torso(WALKER_SLOT, _v, _footVelocity)) return false;
        out.x = _v.x;
        out.y = _v.y;
        out.z = _v.z;
        out.velocityX = _footVelocity.x;
        out.velocityZ = _footVelocity.z;
        return true;
      },
      ownActor: () => this.ownCar(),
      driverOf: (car) => {
        const own = this.ownCar();
        if (car === this.drivenCar()) return own;
        const driver = this.desk.table.driverOf(car);
        return driver === own ? -1 : driver;
      },
      exitSide: (car, side, mayCross) => exitSide(this.live(), this.live()[car]!, this.poles, side, mayCross),
      driverLook: (car) => this.ragdolls.carDriverLook(car),
      seatTable: () => this.desk.table,
      placeCarNear: (actor, x, z, yaw) => {
        this.openWorld.giveGrace(actor);
        const car = this.desk.lastDrivenBy(actor);
        // A car another player drives stays with him, and so does one the released player already sits in.
        const free = car >= 0 && this.desk.table.carOf(actor) < 0 && !this.desk.drivenByOther(car, actor);
        if (free && !this.race.placeNear(car, x, z, yaw)) this.race.resetLobbyCar(car);
        // The law's own fallback would send his start car back, whatever car he drove: it has nothing left to do.
        return true;
      },
      now: () => performance.now() / 1000,
      stepShare: () => this.pace.alpha,
      eye: (ray) => {
        this.camera.getWorldDirection(_v);
        ray.eyeX = this.camera.position.x;
        ray.eyeY = this.camera.position.y;
        ray.eyeZ = this.camera.position.z;
        ray.dirX = _v.x;
        ray.dirY = _v.y;
        ray.dirZ = _v.z;
      },
      throwFigure: (strike, look, life) => {
        // A clip knows guards, not residents: whoever a car runs down flies again in the VIP's suit.
        if (strike.car >= 0) this.race.recorder.strike({ ...strike, guard: -1 });
        return this.ragdolls.throwFigure(strike, this.live(), look, life);
      },
      removeFigure: (slot, spawn) => this.ragdolls.removeDummy(slot, spawn),
      spawnOf: (slot) => this.ragdolls.spawnOf(slot),
      thrownFrom: (car, out) => {
        if (!this.ragdolls.thrownFrom(car, _p)) return false;
        out.x = _p.x;
        out.z = _p.z;
        return true;
      },
      thrownSlot: (car, life) => this.ragdolls.thrownSlot(car, life),
      bodies: this.bodyHost,
      footAnchor: (out) => this.onFoot.flow.active && this.bodyHost.motion(WALKER_SLOT, out),
      ownCarIndex: () => this.ownCar(),
      tethers: () => this.world.tethers,
      playerLook: (actor) => this.ragdolls.riderLook(actor),
      knockWalker: (vx, vy, vz) => this.onFoot.knocked(vx, vy, vz),
      dragWalker: (t) => this.onFoot.dragged(t),
      hookHold: (actor, out) => this.tether.heldPoint(actor, out),
      thrown: (resident, x, y, z) => this.streetVoices.thrown(resident, x, y, z),
      says: (resident, line, after) => this.streetVoices.sayToHim(resident, line, after),
      strikeWalker: (dirX, dirZ) => this.strikeOwnWalker(dirX, dirZ),
      raiseWalker: () => this.onFoot.helpedUp(),
      staggerWalker: (dirX, dirZ) => this.staggerOwnWalker(dirX, dirZ),
      actorPlace: (actor, out) => this.actorPlace(actor, out),
      seated: (actor) => !this.net.client && this.desk.table.carOf(actor) >= 0,
      strikeActor: (victim, dirX, dirZ, knockedOut) => this.strikeActor(victim, dirX, dirZ, knockedOut),
      punchProp: (x, feet, z, dirX, dirZ, blow) => {
        const prop = this.race.punchProp(x, feet, z, dirX, dirZ, blow);
        if (prop < 0) return false;
        const force = forceOf(blow);
        this.audioEffects.cityHit(force.of, propSoundMat(MATERIALS[this.race.heardMaterial(prop, x, z, true)]![0]), force.loud, x + dirX, feet + 1, z + dirZ);
        return true;
      },
      solidMet: (ray, limit, out) => {
        const along = this.race.solidMet(ray, limit);
        if (along < Infinity) out.of = propSoundMat(MATERIALS[this.race.solidMaterial]![0]);
        return along;
      },
      pickDoll: (actor, ray, range, out) => this.pickDoll(actor, ray, range, out),
      pickCar: (ray, range, out) => this.pickCar(ray, range, out),
      strikeDoll: (slot, x, y, z, ray, speed) => this.strikeDoll(slot, x, y, z, ray, speed),
      shotSparks: (x, y, z, ray) => this.shotFx(_p.set(x, y, z), _n.set(-ray.dirX, -ray.dirY, -ray.dirZ)),
      sounds: this.audioEffects,
      shootProp: (ray, limit, vx, vz) => this.race.shootProp(ray, limit, vx, vz),
      propMet: (ray, limit) => this.race.propMet(ray, limit),
      repairs: {
        count: () => this.race.props.length,
        serial: () => this.race.propsSerial,
        broken: (out) => this.race.broken(out),
        isTakenAway: (index) => this.race.isTakenAway(index),
        isPole: (index) => this.race.isPole(index),
        isHeld: (index) => this.race.isHeld(index),
        isKept: (index) => this.race.props[index]!.prefab === PREFAB.lawnChair,
        canStand: (index) => this.race.canStand(index),
        takeAway: (index) => this.race.takeAway(index),
        passing: () => this.race.passing(),
        putAway: (index) => this.race.takeAwayWhole(index),
        mend: (index, swing) => this.race.mend(index, swing),
        reachOf: (index) => this.race.reachOf(index),
        placeOf: (index, out) => {
          const spot = this.race.props[index]!;
          out.isDown = this.race.propKnocked(index);
          const lies = out.isDown && this.ragdolls.propAt(index, _p, _v);
          out.x = spot.x;
          out.z = spot.z;
          out.lieX = lies ? _p.x : spot.x;
          out.lieZ = lies ? _p.z : spot.z;
        },
      },
      chair: this.chairPorts(),
      ownFigure: () => (this.onFoot.footView === "first" ? null : this.onFoot.interact.figure()),
      seats: () => this.onFoot.interact.seatRows(),
      hookWallHits: (listener) => {
        const recorded = this.race.onWallHit;
        this.race.onWallHit = (i, closing, x, z) => {
          recorded(i, closing, x, z);
          listener(closing, x, z);
        };
        return () => {
          this.race.onWallHit = recorded;
        };
      },
      setDayHour: (hour, moon) => {
        this.stage.sky.setMoon(moon);
        this.stage.setDayHour(hour);
        this.smoke.shade = this.cine.tyreSmoke.shade = this.stage.smokeShade;
      },
      drawWeather: (now, map) => {
        if (now === null || map === null) this.weatherArt.clear();
        else this.weatherArt.draw(now, () => cityCover(map.halfX, map.halfZ, (map.roofs ?? []).map(({ roof }) => roof), homeFrontages(map.places), this.race.props));
      },
      strikeLightning: (stroke) => this.weatherArt.strike(stroke),
      forPoles: (note) => this.race.forPoles(note),
      hasStanding: (prefab, x, z, reach) => this.race.hasStanding(prefab, x, z, reach),
      darken: (isDark) => {
        this.race.darken(isDark);
        this.weatherArt.darken(isDark);
      },
      makeFacades: (map) => {
        const places = map.places.filter((place) => place.doorNode >= 0);
        const kit = new FacadeBays(homeFrontages(places), backFrontages(places));
        this.scene.add(kit.group);
        this.queueWarm();
        return kit;
      },
      makeArt: (capacity) => {
        const desktop = this.deviceClass === "desktop";
        const nearSlots = desktop ? NEAR_SLOTS.desktop : NEAR_SLOTS.phone;
        const art = new CivilianArt(nearSlots, capacity, desktop ? DETAIL_SLOTS.desktop : DETAIL_SLOTS.phone, this.roomLights);
        // Here a shot and the hook ask for one person (`CivilianArt.meets`): no other ray skins her mesh for a hit nobody reads.
        for (const mesh of art.dummies) mesh.raycast = () => {};
        art.warmPicks();
        art.floor = this.drawnFloor;
        art.steps = new CrowdSteps(capacity, this.cine.marks, nearSlots);
        this.scene.add(art.group);
        this.queueWarm();
        return art;
      },
      makeAnimals: (residents, dogs) => {
        const animals = new AnimalArt(residents, dogs);
        animals.bodies = () => this.ragdolls.pickMesh;
        animals.floor = this.drawnFloor;
        animals.steps = new CrowdSteps(residents + dogs, this.cine.marks);
        animals.leashes.hands = (person, palm, hips) => this.openWorld.leashHand(person, this.ragdolls.pickMesh, palm, hips);
        this.scene.add(animals.group);
        this.queueWarm();
        return animals;
      },
      livedSeconds: secondsOfGameMinutes(MINUTES_PER_GAME_DAY),
      makeLife: (capacity, places) => {
        const life = new LifeArt(capacity, places);
        life.prams.floor = this.drawnFloor;
        life.prams.pressInto(this.cine.marks.prams);
        this.scene.add(life.group);
        this.queueWarm();
        return life;
      },
      headstone: (grave, stands) => {
        const index = this.race.props.findIndex(({ style }) => style === headstoneStyle(grave));
        if (index < 0) return;
        this.race.propStands(index, stands);
        this.ragdolls.standProp(index, stands);
      },
      horn: (car) => {
        const at = this.live()[car]?.group.position;
        if (at !== undefined && this.isHeard) this.audio.horn(car, at.x, at.y + 0.6, at.z);
      },
      garageDoor: (open) => {
        const stands = open < GARAGE_DOOR_PASSES;
        if (stands === this.garageDoorStands) return;
        this.garageDoorStands = stands;
        const index = this.race.props.findIndex(({ style }) => style === GARAGE_DOOR_STYLE);
        if (index < 0) return;
        this.race.propStands(index, stands);
        this.ragdolls.standProp(index, stands);
      },
      playersCars: {
        lastDrivenBy: (actor) => this.desk.lastDrivenBy(actor),
        onFootAt: (actor, out) => (actor === this.ownCar() ? this.onFoot.away >= 0 : this.desk.table.carOf(actor) < 0) && this.playerSpot(actor, out),
        holds: (actor) => (actor === this.ownCar() ? this.onFoot.hands.held : this.openWorld.playerHolds(actor)),
        isDriven: (car) => this.desk.table.driverOf(car) >= 0,
        myCar: () => this.onFoot.away,
        give: () => this.onFoot.hands.give(),
      },
      towCable: {
        tie: (truck, car, byNose) => {
          const { tethers } = this.world;
          // A full set would give up a player's cable for it.
          if (tethers.count === MAX_TETHERS) return -1;
          const slot = tethers.open();
          tethers.setEnd(slot, 0, truck, 0, TOW_ROLLER.y, TOW_ARM.z);
          tethers.setWinch(slot, TOW_PULL, TOW_DRAWS);
          const towed = this.live()[car]!;
          const plan = towed.cage.fields.planBox;
          tethers.setEnd(slot, 1, car, 0, TOWED_AT_Y, byNose ? plan[3]! : plan[2]!);
          tethers.setApart(slot, TOW_ROOM - TOW_ARM.z + (byNose ? plan[3]! : tailReach(towed.style, -plan[2]!)));
          if (tethers.fit(slot, this.live())) return slot;
          tethers.release(slot);
          return -1;
        },
        span: (slot) => {
          const { tethers } = this.world;
          return this.isTowCable(slot) && tethers.anchor(slot, 0, this.live(), _p) && tethers.anchor(slot, 1, this.live(), _n) ? _p.distanceTo(_n) : -1;
        },
        wind: (slot, length) => {
          const { tethers } = this.world;
          if (!this.isTowCable(slot)) return;
          const behind = tethers.apartOf(slot) + TOW_PLAY + TOW_ARM.z - Math.abs(tethers.point(slot, 1, _p).z);
          tethers.wind(slot, Math.max(length, hypot2(behind, TOW_ARM.y - TOWED_AT_Y)));
        },
        lift: (slot) => {
          const { tethers } = this.world;
          if (!this.isTowCable(slot) || !tethers.anchor(slot, 0, this.live(), _p) || !tethers.anchor(slot, 1, this.live(), _n)) return;
          const truck = tethers.endCar(slot, 0);
          const { yaw } = this.live()[truck]!;
          const straight = -((_n.x - _p.x) * detSin(yaw) + (_n.z - _p.z) * detCos(yaw)) / Math.max(0.01, hypot2(_n.x - _p.x, _n.z - _p.z));
          const near = (TOW_ROLLER.from - tethers.length(slot)) / (TOW_ROLLER.from - TOW_ROLLER.to);
          const share = Math.max(0, Math.min(1, near)) * Math.max(0, Math.min(1, (straight - TOW_ROLLER.slant) / (TOW_ROLLER.straight - TOW_ROLLER.slant)));
          tethers.setEnd(slot, 0, truck, 0, TOW_ROLLER.y + (TOW_ARM.y - TOW_ROLLER.y) * share, TOW_ARM.z);
        },
        steady: (truck, id, byNose, dt) => {
          const { group, angular, yaw } = this.live()[id]!;
          const ahead = this.live()[truck]!;
          const line = detAtan2(ahead.group.position.x - group.position.x, ahead.group.position.z - group.position.z);
          angular.y += (TOW_RIGHTS * wrapPi(line - yaw - (byNose ? 0 : Math.PI)) - TOW_DAMPS * (angular.y - ahead.angular.y)) * dt;
          _n.set(0, 0, 1).applyQuaternion(group.quaternion);
          _p.set(0, 1, 0).applyQuaternion(group.quaternion);
          const across = _p.x * _n.z - _p.z * _n.x;
          // On its roof it is balanced: the arm turns it over all the same, the way it leans already.
          const leans = _p.y < 0 ? Math.sign(across || 1) : across;
          angular.addScaledVector(_n, (TOW_RIGHTS * leans - TOW_DAMPS * angular.dot(_n)) * dt);
        },
        cut: (slot) => {
          if (this.isTowCable(slot)) this.world.tethers.release(slot);
        },
      },
      signsOn: () => this.showTrackDebug,
      makeSigns: (places) => {
        const signs = new OpenWorldSigns(places);
        this.scene.add(signs.group, signs.spillGroup);
        return signs;
      },
      makeFeedSigns: (places) => {
        const signs = new FeedSignArt(places, this.race.props);
        this.scene.add(signs.mesh);
        this.queueWarm();
        return signs;
      },
      cull: {
        eyes: () => eyes,
        solids: () => {
          const sight = this.race.courseSight();
          return sight === null ? NO_SOLIDS : hidingSight(sight).occ;
        },
        playerCars: () => {
          const racers = this.race.racers;
          let count = 0;
          // The free roam has no entrants: the seats say which cars have a player in them.
          if (this.race.free) for (let id = 0; id < this.carCount; id++) if (this.desk.table.takenMask(id) !== 0) playerCars[count++] = this.cars[id]!;
          for (let at = 0; at < racers.length; at++) {
            const car = this.cars[racers[at]!.id];
            if (car !== undefined && racers[at]!.kind !== "ai") playerCars[count++] = car;
          }
          playerCars.length = count;
          return playerCars;
        },
        walker: () => (this.ragdolls.walkerTorso(walkerStand.group.position) ? walkerStand : null),
        others: (out, from) => this.openWorld.sightOthers(out, from),
        detail: () => this.detail,
        followed: () => this.followedCar(),
        replaying: () => this.highlights.playing,
      },
      law: {
        solids: () => this.race.courseObstacles(),
        hurdles: () => this.race.courseHurdles(),
        hunters: (racers, units) => this.race.courseHunters(racers, units),
        playerBusted: (carIndex) => this.race.resetLobbyCar(carIndex),
        actorDoes: (actor, out) => (actor === this.ownCar() ? this.onFoot.does(out) : this.openWorld.playerDoes(actor, out)),
        fells: (actor, vx, vy, vz) => {
          if (actor === this.ownCar()) this.onFoot.knocked(vx, vy, vz);
          else this.openWorld.strikePlayer(actor, vx, vy, vz);
        },
        footArrest: {
          held: (isHeld) => this.onFoot.held(isHeld),
          climbsDown: (way) => this.onFoot.climbsDown(way),
          goesIn: () => this.onFoot.goesIn(),
          letGo: () => this.onFoot.letGo(),
          knockedOut: () => this.onFoot.knockedOut(),
          busted: () => this.onFoot.arrest(),
          led: (x, z) => this.onFoot.lead(x, z),
          taken: (carIndex) => this.onFoot.take(carIndex),
          delivered: (x, z, yaw, letGo = false) => {
            this.openWorld.giveGrace(this.ownCar());
            this.blink();
            this.onFoot.deliver(x, z, yaw, letGo ? null : this.openWorld.heldAt(x, z));
          },
          freed: (x, z, yaw) => this.onFoot.free(x, z, yaw),
        },
        sirens: (id, on) => {
          const car = this.cars[id];
          if (car && car.sirens !== on) car.setSirens(on);
        },
        lineOfSight: (ax, az, bx, bz) => {
          const sight = this.race.courseSight();
          if (sight === null) return true;
          const ground = activeGround();
          return sightLine(hidingSight(sight), ax, ground.heightAt(ax, az) + EYE_HEIGHT, az, bx, ground.heightAt(bx, bz) + EYE_HEIGHT, bz) >= 0;
        },
      },
      traffic: {
        cars: () => this.live(),
        ensureCars: (count, bodyOf) => this.ensureCars(count, bodyOf),
        seated: (id) => id === this.race.self || this.netSeats.has(id) || this.desk.table.driverOf(id) >= 0,
        ridden: (id) => this.desk.isRidden(id),
        kept: (id) => this.desk.isKept(id),
        hasGuest: () => this.netSeats.size > 0,
        roped: (id) => this.world.tethers.holdsCar(id),
        cables: (out) => this.world.tethers.spans(this.live(), out),
        place: (id, x, z, yaw, colour) => this.standTrafficCar(this.live()[id]!, x, z, yaw, colour),
        putAway: (id) => this.storeTrafficCar(this.live()[id]!, id),
        carBecomes: (from, to) => {
          // The car that drives on stands there already, whole: the parked one's dents and scratches go along with whoever sits in it.
          const parked = this.live()[from]!;
          if (carriesWreck(parked)) {
            this.handedOver.read(parked);
            this.handedOver.lay(this.live()[to]!);
            this.live()[to]!.setPaintRoughness(parked.lookMeshes().bodyPaint.roughness);
          }
          this.desk.carBecomes(from, to);
        },
        markPolice: (from, count) => this.setPolice(from, count),
        sirens: (id, on) => {
          const car = this.cars[id];
          if (car && car.sirens !== on) car.setSirens(on);
        },
        openDoor: (id, radians, far) => this.cars[id]?.setClipDoor(far === true ? -DRIVER_SIDE : DRIVER_SIDE, radians),
        groundAt: (x, z) => activeGround().heightAt(x, z, 0.5),
        setBody: (id, style) => this.matchCar(id, style, STYLE_CLASS[style]),
        release: (id) => {
          const car = this.live()[id]!;
          if (this.carFades.letBe(id)) this.storeTrafficCar(car, id, true);
          car.stored = false;
        },
        setFreeDrivers: (drivers) => {
          this.race.freeDrivers = drivers;
        },
        makeLights: () => {
          const lights = new TrafficLightArt(buildRoadNetwork(openWorldGeometry(LAYOUT)));
          this.scene.add(lights.group);
          this.race.followSignals((head, by, broken) => lights.move(head, by, broken));
          this.queueWarm();
          return {
            update: (seconds) => lights.update(seconds),
            darken: (isDark) => lights.darken(isDark),
            dispose: () => {
              this.scene.remove(lights.group);
              lights.dispose();
            },
          };
        },
      },
      makeServices: (litter, isLifted) => {
        const pieces = new LitterArt(litter, isLifted);
        // A second set of the bodies, and a third, are made when that many cars wear the same (one stolen and one at work).
        const sets: ServiceShells<DeformableCar>[] = [];
        const addSet = (): void => {
          const shells = new ServiceShells<DeformableCar>(nameDoors);
          applyCarFinish(shells.waiting, finishForTier(this.cine.tier));
          this.scene.add(shells.waiting);
          sets.push(shells);
        };
        addSet();
        const roller = new RollerDoor();
        this.scene.add(pieces.mesh, roller.mesh);
        this.queueWarm();
        return {
          update: (cars, bodies, eyeX, eyeZ, door, seconds, ambulance, loading) => {
            for (let set = 0; set < bodies.length; set++) {
              if (set >= sets.length && isWorn(bodies[set]!)) addSet();
              sets[set]?.update(cars, bodies[set]!, seconds, set === 0 ? ambulance : -1, loading);
            }
            roller.update(door);
            pieces.update(eyeX, eyeZ);
          },
          lifted: () => pieces.recheck(),
          slide: (slot, x, z) => pieces.slide(slot, x, z),
          dispose: () => {
            this.scene.remove(pieces.mesh);
            // three reads a batch's textures as a compile comes to it: freed under one, it ended that compile with an error.
            if (this.webgpu === null) pieces.dispose();
            else void this.afterWarm(() => pieces.dispose());
            for (const shells of sets) {
              this.scene.remove(shells.waiting);
              shells.dispose();
            }
            roller.dispose();
          },
        };
      },
      makeInteriors: (map) => {
        const isDesktop = this.deviceClass === "desktop";
        makeScreens(!isDesktop);
        const show = { full: isDesktop, still: this.clock.reduceMotion, swell: (dt: number) => this.audio.worldSwell(dt) };
        const interiors = new InteriorSet(map, isDesktop ? ROOF_WORKS_REACH.desktop : ROOF_WORKS_REACH.phone, show);
        this.scene.add(interiors.group);
        this.queueWarm();
        this.roomLights.value = interiors.lights;
        interiors.onSolids((boxes) => this.ragdolls.setFixedBoxes(boxes));
        return interiors;
      },
      golfHeads: {
        isClear: (ax, ay, az, bx, by, bz) => {
          const sight = this.race.courseSight();
          return sight === null || (sightLine(hidingSight(sight), ax, ay, az, bx, by, bz) >= 0 && !inLeaves(sight, _p.set(ax, ay, az), _n.set(bx, by, bz), Infinity));
        },
        isInMenu: () => this.race.menuOpen,
        callOut: (name, line, answer) => this.onFoot.calledTo(name, line, answer),
      },
      makeGolfBalls: () => {
        const art = new GolfBallArt(GOLF_BALLS, TEES.length, CRACKS);
        this.scene.add(art.mesh, art.panes);
        this.queueWarm();
        return art;
      },
    });
  }

  /** How high the open world's street is drawn (`DrawnFloor`), from its art's building on; null on any other course. */
  private drawnFloor: DrawnFloor | null = null;
  /** The light of the city's rooms, for whoever is drawn in them. */
  private readonly roomLights: { value: RoomLit | null } = { value: null };

  /** The open world's traffic car stood on its street space: repaired, at rest, on the ground there, drawn and simulated. */
  /** The damage of a parked car that drives on as another (`carBecomes`). */
  private readonly handedOver = new CarDamage();
  /** What a traffic car needs each time it is stood on a space (`TrafficDress`). */
  private readonly trafficDress = new TrafficDress<DeformableCar>(
    (car) => this.dressCar(car),
    (car, colour) => {
      wearCarLook(car, { ...NO_CAR_PICK, body: colour }, null);
      applyCarFinish(car.group, finishForTier(this.cine.tier));
    },
  );

  /** Whether course `trackId`'s art draws the far scenery clumps and what stands past it (`environment.beyond`): a desktop at the full scenery share. A phone, and the course's load for the ragdoll worker, leave them out. */
  private drawsFar(trackId: string): boolean {
    const desktop = this.deviceClass === "desktop";
    return desktop && sceneryShare(trackId, this.cine.tier, desktop) >= 1;
  }

  private standTrafficCar(car: DeformableCar, x: number, z: number, yaw: number, colour: number | null): void {
    car.stored = false;
    car.group.visible = true;
    car.spawnFacing(x, z, yaw, 0);
    car.group.position.y = activeGround().heightAt(x, z, 0.5);
    layOnGround(car);
    // Repaired: a wreck kept on another solver (`toggleDeformMode`) takes the picked one, and `stand` seldom dresses it whole.
    car.deform.setMode(this.deformMode);
    this.trafficDress.stand(car, colour);
  }

  /** Guest: car `i` wears paint number `paint`, the one the host's traffic stood it in. */
  private hearCarPaint(i: number, paint: number): void {
    const car = this.live()[i];
    const colour = this.showOpenWorld ? trafficPaintOf(paint) : null;
    if (car !== undefined && this.trafficDress.wornBy(car) !== colour) this.trafficDress.stand(car, colour);
  }

  /** Whether cable `slot` is one nobody fired, the tow truck's: a full set gives its slot to the next hook. */
  private isTowCable(slot: number): boolean {
    const { tethers } = this.world;
    return tethers.isAlive(slot) && tethers.owner(slot) < 0;
  }

  /** The open world's traffic car put away far off the course: hidden, still, and not simulated (`EPICENTER.storedSkip`). */
  private storeTrafficCar(car: DeformableCar, id: number, atOnce = false): void {
    // A wreck towed away goes first, as the wreck it is; `storeCleared` stores it once it has gone.
    if (!atOnce && car.crashed && car.group.visible && this.carFades.clear(id, car)) return;
    car.stored = true;
    car.group.visible = false;
    car.spawnFacing(STORE_AT.x + id * STORE_AT.step, STORE_AT.z, 0, 0);
  }

  /** The map the open world's crowd lives on (the open world's builder line calls it once). */
  startOpenWorld(map: OpenWorldMap): void {
    this.openWorld.startOpenWorld(map);
  }

  protected override crowdLink(): CrowdLink | null {
    return this.openWorld.link();
  }

  protected override lookAtText(): LookAtHud | null {
    return this.openWorld.lookAt();
  }

  protected override thoughtsHud(): Pick<CrashHudState, "heads" | "mind" | "society" | "people"> {
    return this.openWorld.thoughts;
  }

  /**
   * What the quick-report button sends: the picture on screen, the last minute and a half (`StateLog`), the HUD as it stands, the cars out, and in the open world of the host or solo the whole city, packed as for
   * who joins late (`takeCity` reads it back).
   */
  async quickReport(): Promise<{ payload: object; context: SubmitContext }> {
    const picture = await this.nextPicture();
    const { position, quaternion } = this.camera;
    const city = this.showOpenWorld ? this.openWorld.packedCity() : null;
    const cars = this.live().flatMap((car, index) => {
      if (car.stored) return [];
      const { x, y, z } = car.group.position;
      const { velocity } = car;
      return [{ index, style: car.style.id, x, y, z, yaw: car.yaw, vx: velocity.x, vy: velocity.y, vz: velocity.z, crashed: car.crashed, thrown: car.driverOut !== null, runs: car.deform.drivetrainAlive, driver: this.driverActor(index), held: this.showOpenWorld ? this.openWorld.holdOf(index) : null }];
    });
    // A private room's code is its password: it stays here, and so does who is in it.
    const { role, tx, car, snapHz, bytesPerSec, problem, public: publicKind, peers } = this.net.status();
    const payload = {
      address: withoutRoom(window.location.search + window.location.hash),
      camera: { at: position.toArray(), turn: quaternion.toArray() },
      picture,
      log: this.stateLog.rows,
      hud: this.hudStore.get(),
      net: { role, tx, car, snapHz, bytesPerSec, problem, public: publicKind, peers: peers.length },
      cars,
      city: city === null ? null : base64Of(city),
    };
    return { payload, context: this.submitContext() };
  }

  private readonly moments = new MomentLog();
  private readonly onPageError = (e: Event): void => this.moments.fail(e instanceof ErrorEvent ? (e.error ?? e.message) : e instanceof PromiseRejectionEvent ? e.reason : e.type);
  private readonly readMoment = (): { self: number[] | null; city: CityMoment | null } => {
    const own = this.live()[this.ownCar()];
    const self = this.ragdolls.walkerTorso(_p) ? _p.toArray() : own ? own.group.position.toArray() : null;
    return { self, city: this.showOpenWorld ? this.openWorld.moment(this.camera.position.x, this.camera.position.z) : null };
  };
  private lastTen: Promise<LastTen> | null = null;

  /** The capture tool's press: the last ten seconds are cut out of the recorder now, whatever ran in them, and wait for the page to send them (`takeLastTen`). */
  override captureLastTen(): void {
    if (!this.showLastTen) return;
    this.lastTen = this.makeLastTen();
    this.lastTenPresses++;
    this.emitHud();
  }

  /** What the last press kept. */
  takeLastTen(): Promise<LastTen> | null {
    return this.lastTen;
  }

  private async makeLastTen(): Promise<LastTen> {
    const { recorder } = this.race;
    const isKept = this.isRecorded && !this.net.client && recorder.courseId === (this.derbyMode ? DERBY_CLIP : this.race.courseId);
    const cars = this.live();
    const cut = isKept ? recorder.cut(LAST_TEN_S, cars.indexOf(this.onFoot.active ? this.nearestCar(this.camera.position) : (this.followedCar() ?? this.nearestCar(this.camera.position)))) : null;
    const notes: string[] = [];
    if (cut === null) notes.push(this.net.client ? "A guest's cars are the host's: no replay, only what was on screen." : "Nothing is recorded in this scene: no replay, only what was on screen.");
    if (cut?.cabled) notes.push("A hook's cable was out: the replay has none, so the cars on it go another way.");
    if (cut !== null && this.race.phase === "finished") notes.push("The race was over: the replay ends when its recording did.");
    if (this.showOpenWorld) notes.push("The replay has the cars. The people, the police and the law are in `moments`, four times a second.");
    const rows = [...this.moments.rows];
    const city = this.showOpenWorld && this.openWorld.city ? cityStart(this.openWorld.city.state) : null;
    const [report, clip] = await Promise.all([this.quickReport(), cut === null ? null : encodeSaved(cut.clip)]);
    const seconds = cut === null ? 0 : cut.clip.h.reduce((sum, h) => sum + h, 0);
    return {
      context: report.context,
      payload: { ...report.payload, mode: report.context.scene, seconds, clip, notes, start: city, moments: rows, errors: this.moments.errors },
      text: clip ?? "",
      said: cut === null ? "Saved what is on screen" : `Saved the last ${Math.min(LAST_TEN_S, Math.round(seconds))} seconds`,
    };
  }

  /** The next frame drawn, as a JPEG no wider than `REPORT_PICTURE_PX` (a data URL). Asked for between two frames, it runs right after the draw, while the canvas still holds it. */
  private nextPicture(): Promise<string> {
    return new Promise((resolve) => {
      window.requestAnimationFrame(() => {
        const drawn = this.renderer.domElement;
        const scale = Math.min(1, REPORT_PICTURE_PX / drawn.width);
        const small = document.createElement("canvas");
        small.width = Math.round(drawn.width * scale);
        small.height = Math.round(drawn.height * scale);
        small.getContext("2d")!.drawImage(drawn, 0, 0, small.width, small.height);
        resolve(small.toDataURL("image/jpeg", REPORT_PICTURE_QUALITY));
      });
    });
  }

  /** A name in the thoughts or society panel was clicked: the camera goes to resident `resident` and stays with her (`OpenWorld.watchPerson`). */
  watchPerson(resident: number): void {
    if (this.showOpenWorld && this.openWorld.watchPerson(resident)) this.emitHud();
  }

  /** Where the thought labels of the people `ids` go on a `width` x `height` (px) page (`OpenWorldThoughts.lay`). */
  layHeads(ids: readonly number[], width: number, height: number): Float32Array {
    return this.openWorld.thoughts.lay(ids, this.camera, width, height);
  }

  protected override bustText(): ChaseHud | null {
    return this.openWorld.bustOf(this.race.self);
  }

  protected override weatherShown(): WeatherChoice {
    return this.showOpenWorld && this.net.client ? this.openWorld.roomWeather() : this.courseWeatherNow();
  }

  /** The weather over a course or the derby: his own pick, a campaign round's own before it, or as a guest his host's. */
  private courseWeatherNow(): WeatherChoice {
    return this.net.client ? this.hostWeather : (this.race.roundWeather ?? this.weather);
  }

  /** What the rain falls on: a course's ground and roofs, or (null) the derby's arena. */
  private coverOf(course: Track | null): RainCover {
    return course === null ? openCover(this.derbyGround, DERBY_RADIUS + ROUND_ARENA) : courseCover(course, this.race.props);
  }

  /** Before the cars are stepped: the weather over the race course or the derby in play; the city has its own (`OpenWorldWeather`), the other scenes none. Whichever is left clears the sky first: both draw with `weatherArt`. */
  private weatherFrame(wallDt: number): void {
    if (!this.showOpenWorld) this.openWorld.stopWeather();
    if (this.derbyMode || (this.race.active && !this.showOpenWorld)) this.courseWeather.frame(this.courseWeatherNow(), this.highlights.weather, wallDt);
    else this.courseWeather.stop();
  }

  protected override isBlind(): boolean {
    return this.onFoot.isBlind;
  }

  protected override get carRadio(): CarRadios | null {
    return this.showOpenWorld && this.audioOn && this.musicVolume > 0 ? this.openWorld.radios : null;
  }

  protected override gameMinuteText(): number | null {
    return this.showOpenWorld ? this.openWorld.gameMinute() : null;
  }

  protected override cityHud(): CityHud | null {
    return this.cityMap.hud();
  }

  /** Where the players are and which way the camera looks this frame (`CITY_VIEW`), for the compass and the maps. */
  cityView(): Float32Array {
    return this.cityMap.view();
  }

  /** The camera's projection times its view this frame, column by column, for the senses. */
  cityClip(): ArrayLike<number> {
    return this.cityMap.clipNow();
  }

  /** The place the compass and the maps lead the player to: the marker `id`, or none (also when it was the one already). */
  pickMarker(id: string | null): void {
    this.cityMap.select(id);
    this.emitHud();
  }

  /** What the camera looks at while it is not on the player: the free eye itself, whoever Auto films, or the car it follows; false while it is on him. */
  private eyeSpot(out: { x: number; z: number }): boolean {
    const { view } = this;
    const at = view.flying ? this.camera.position : this.autoCamOn ? view.look : this.onFoot.active ? null : this.followedCar()?.group.position;
    if (!at) return false;
    out.x = at.x;
    out.z = at.z;
    return true;
  }

  /** Where player `actor` is: this machine's own by his walker, another by the host's word, and whoever is on foot for nobody in the car he sits in. */
  private playerSpot(actor: number, out: { x: number; z: number; heading: number }): boolean {
    const self = actor === this.ownCar();
    if (self ? this.actorPlace(actor, _actorSpot) : this.openWorld.playerSeen(actor, out)) {
      if (self) Object.assign(out, { x: _actorSpot.x, z: _actorSpot.z, heading: _actorSpot.heading });
      return true;
    }
    const seated = this.desk.table.carOf(actor);
    const car = this.live()[seated >= 0 || !self ? seated : this.drivenCar()];
    if (car === undefined || car.stored) return false;
    out.x = car.group.position.x;
    out.z = car.group.position.z;
    out.heading = car.yaw;
    return true;
  }

  protected override onAirText(): FootHud["said"] {
    return this.showOpenWorld ? this.radioCaption.said : null;
  }

  /** He hears the pirate radio in the street, and at the wheel with the music up or the radio's voice on. */
  private hearRadio(wallDt: number): void {
    const spot = this.onFoot.active ? (this.ragdolls.walkerTorso(_p) ? _p : null) : (this.cars[this.seat.carIndex]?.group.position ?? null);
    const hears = spot !== null && (this.onFoot.active || (this.audioOn && (this.musicVolume > 0 || this.cityVoice.phase === "on")));
    this.radioCaption.frame(this.showOpenWorld ? this.openWorld.city : null, spot?.x ?? 0, spot?.z ?? 0, hears, wallDt);
  }

  /** Who and what speaks where the camera is: the pirate radio, then the people in the street. */
  private hearVoices(scene: AmbientScene, wallDt: number): void {
    const { city } = this.openWorld;
    const { x, y, z } = _p.setFromMatrixPosition(this.camera.matrixWorld);
    scene.air = this.airWaves.frame(city, x, y, z, this.desk.myCar(), wallDt);
    scene.mouths = this.streetVoices.frame(city, x, y, z, this.airWaves.isHeard, wallDt, slowRate(this.clock.timeScale * this.cine.timeWarp));
  }

  /** The voice comes on where it is switched on: not on a phone, whose memory for it nobody has measured. */
  override setSpeech(on: boolean): void {
    super.setSpeech(on);
    this.cityVoice.set(on && this.deviceClass === "desktop");
  }

  protected override speechState(): SpeechState {
    return { phase: this.deviceClass === "desktop" ? this.cityVoice.phase : "none", megabytes: this.cityVoice.megabytes };
  }

  protected override get autoCamOn(): boolean {
    return this.showOpenWorld && this.openWorld.autoOn;
  }

  protected override skipDay(direction: 1 | -1): boolean {
    return this.showOpenWorld && this.openWorld.skipDay(direction);
  }

  protected override restartCity(): void {
    // Under the loading screen no time has passed in it: the saved car, which comes then, must not have it built twice.
    if (this.showOpenWorld && !this.warming) this.openWorld.restart();
  }

  protected override cycleAutoSubject(dir: 1 | -1): boolean {
    if (!this.showOpenWorld) return false;
    // Nobody's car is followed there, so at the wheel the keys do nothing with the camera on him.
    return this.openWorld.autoOn ? this.openWorld.cycleAuto(dir) || true : this.seat.mode === "drive";
  }

  override toggleWatch(): boolean {
    if (!this.showOpenWorld || this.race.menuOpen) return false;
    if (this.openWorld.autoOn) this.openWorld.setAuto(false);
    else this.openWorld.callAuto();
    this.emitHud();
    return true;
  }

  /** The HUD's previous (-1) and next buttons while the camera watches others. */
  watchNext(dir: 1 | -1): void {
    if (this.autoCamOn) this.cycleAutoSubject(dir);
    this.emitHud();
  }

  /** The camera is off watching others, so the mouse is its own and not his hands'. */
  private get watchesOthers(): boolean {
    return this.showOpenWorld && this.openWorld.watching;
  }

  /** The orbit the Auto camera hands the view to while the player turns it. */
  private autoOrbitOfView: AutoOrbit | null = null;

  /** In the open world the driven car's last view (the hood's) is followed by Auto, and Auto by the first (the chase); one the watch key or a name brought up goes back to the view he had. */
  protected override cycleAutoCamera(): boolean {
    if (!this.showOpenWorld || this.seat.mode !== "drive") return false;
    if (this.openWorld.autoOn) {
      const { watching } = this.openWorld;
      this.openWorld.setAuto(false);
      return watching;
    }
    if (this.seat.view !== "first") return false;
    this.openWorld.setAuto(true);
    return true;
  }

  private makeRace(): RaceDirector {
    return new RaceDirector({
      scene: this.scene,
      camera: this.camera,
      view: this.quality.view,
      sun: this.sun,
      sunOffset: this.stage.sunOffset,
      sunRight: this.stage.sunRight,
      sunUp: this.stage.sunUp,
      setTimeOfDay: (time) => this.stage.setTime(time),
      seat: this.seat,
      live: () => this.live(),
      setCarCount: (n) => this.ensureCars(n),
      setPolice: (from, count) => this.setPolice(from, count),
      dress: (car) => this.dressCar(car),
      setPaused: (on) => {
        const changed = this.playing === on;
        this.playing = !on;
        if (changed) this.uiSound(on ? "open" : "close");
        this.emitHud();
      },
      leave: () => this.setScene("fleet"),
      watchCam: () => {
        this.view.leaveFree(); // Watch Cam ends the free view too, or its begun/userFramed state outlives the switch.
        this.view.spec = "auto";
      },
      hitFx: this.hitFx,
      shotFx: this.shotFx,
      throwPassenger: (car, look) => this.ragdolls.throwPassenger(car, look),
      throwFigure: (strike) => this.ragdolls.throwFigure(strike, this.live()),
      hit: (i, closing) => this.noteHit(i, closing),
      heard: (car, impulse, x, z, index, knocked) => {
        if (!this.isHeard) return;
        const struck = this.live()[car];
        if (!struck) return;
        const at = struck.group.position;
        this.audioFeed.wall(struck, impulse, knocked ? at.x : x, at.y, knocked ? at.z : z, propSoundMat(MATERIALS[this.race.heardMaterial(index, x, z, knocked)]![0]));
      },
      knockProp: (index, car, vx, vy, vz, at) => {
        this.ragdolls.knockProp(index, car, vx, vy, vz, at);
        const post = this.race.postAt(index);
        if (post !== null) this.tether.postBroke(post.x, post.z, post.top);
        // One that lay there before this machine came is drawn falling with no car near.
        if (car >= 0 && this.race.isPole(index)) {
          const pole = this.race.props[index]!;
          this.transformerBlows(pole);
          this.openWorld.poleFell(car, pole.x, pole.z);
        }
      },
      mendProp: (index, swing) => this.ragdolls.mendProp(index, swing),
      takePropAway: (index) => this.ragdolls.takePropAway(index),
      someoneAt: (isThere) => this.ragdolls.someoneAt(isThere) || [...this.netSeats.keys()].some((actor) => this.openWorld.playerPlace(actor, _actorSpot) && isThere(_actorSpot.x, _actorSpot.y, _actorSpot.z, false)),
      hooked: (index) => this.tether.ties(index),
      buildArt: (track, placed, drawn, arm) => {
        this.queueWarm();
        const art = new TrackArt(track, placed, this.stage, thinScenery(drawn, sceneryShare(track.id, this.cine.tier, this.deviceClass === "desktop"), this.drawsFar(track.id)), reliefForTier(this.cine.tier, this.cine.marks.phone), this.deviceClass !== "desktop", this.drawsFar(track.id));
        this.ragdolls.setCourse(track, placed, art.props, arm);
        art.props?.pressInto(this.cine.marks.props);
        this.drawnFloor = track.id === OPENWORLD_ID ? new DrawnFloor(art.sceneryPlaced, openWorldGeometry(LAYOUT)) : null;
        art.props?.standOn(this.drawnFloor);
        return art;
      },
      retireArt: (art) => {
        if (this.webgpu === null) art.dispose();
        else {
          // The look goes back when the art leaves, as WebGL's disposal does: the deferred disposal would recolour the next course's lit stage.
          art.release();
          void this.webgpu.mirror.settled().then(() => this.afterWarm(() => art.dispose()));
        }
      },
      drawsFar: (trackId) => this.drawsFar(trackId),
      markBounds: (minX, minZ, maxX, maxZ) => this.cine.marks.setBounds(minX, minZ, maxX, maxZ),
      // tickInner's wreck-slide rule (`bleedAfterSlide` once the crash clock is past the hit).
      bleeds: () => this.clock.wallSinceImpact > 0.2,
      reelReady: (clips, since) => void this.startReel(clips, since),
      clear: () => this.clearScene(),
      heardMeter: (i) => this.net.heard(i),
      afoot: (i) => this.awayCar() === i,
      roped: (i) => this.world.tethers.pullsCar(i),
      led: (i, out) => (this.openWorld.isTowTruck(i) ? 0 : this.world.tethers.leadOf(i, this.live(), out)),
      carStood: (car) => this.tether?.carStood(car),
      runsCars: () => !this.net.client,
    });
  }

  private makeCityCine(): CityCine {
    const solids = new ChaseSolids(() => {});
    return new CityCine({
      ragdolls: this.ragdolls,
      camera: this.camera,
      clock: this.clock,
      pad: this.pad.state,
      cine: this.cine,
      now: () => this.elapsedWall,
      offered: () => this.showOpenWorld && !this.race.menuOpen && !this.view.flying && this.autoSlomo && this.clock.userTimeScale === null && this.cine.tier !== "off",
      car: () => this.carOnScreen(),
      alone: () => !this.net.client && this.netSeats.size === 0,
      firstCrash: (contact, normal, closing) => this.beginCinematic(contact, normal, closing, true),
      laterCrash: (contact, normal) => this.laterCrash(contact, normal),
      crashSight: () => this.crashSight(),
      thrownFrom: (car) => (this.onFoot.active && this.onFoot.flow.car === car ? WALKER_SLOT : this.ragdolls.thrownSlot(car)),
      cars: () => this.live(),
      solids: () => solids.frame(this.race.courseSight(), false, this.live(), null),
      isSomebodyNear: (x, z, within) => this.openWorld.isSomebodyNear(x, z, within),
      lens: () => this.view.lens,
    });
  }

  /** The car the open world's camera is on: the one Auto follows, else the one he sits in or follows; -1 while he is on foot. */
  private carOnScreen(): number {
    if (this.openWorld.autoOn && this.openWorld.autoCar >= 0) return this.openWorld.autoCar;
    return this.onFoot.active || this.seat.mode === "global" ? -1 : this.seat.carIndex;
  }

  /** The solids the eye that rides with a thrown driver keeps out of: a course's. */
  private readonly rideSolids = (): Sight => this.chaseSight(false);

  private makeHighlights(): ReelDirector {
    return new ReelDirector({
      carsOf: (clip) => clip.cars.map((c) => this.cars[c.slot]!),
      live: () => this.live(),
      scene: { dress: (car) => this.dressCar(car), collide: (car, slot, h) => (this.derbyMode ? this.derbyCollide(car, slot, h) : this.race.courseHit(car, slot, h)), restore: (slot, mem, at) => this.race.remember(slot, mem, at), stored: (slot, x, z) => this.race.stored(slot, x, z), knocks: (bits) => this.race.knockTo(bits), leans: (leans) => this.race.leanTo(leans), guards: () => this.race.guardSpec(), blend: this.blend },
      resetProps: () => this.race.resetProps(),
      clear: () => this.clearLocal(),
      sight: (focus) => this.sceneSight(focus, true),
      still: () => this.sceneSight(null, false),
      clock: this.clock,
      crash: (contact, normal, source) => this.cine.beginCrashCam(contact, normal, this.crashSight(), this.clock.hold, source),
      impact: (contact, normal, closing) => this.beginCinematic(contact, normal, closing, false),
      hit: (contact, normal, impulse) => {
        this.hitFx(contact, normal, impulse);
        if (this.isHeard) this.audioFeed.wall(this.nearestCar(contact), impulse, contact.x, contact.y, contact.z, FIBREGLASS);
      },
      fudge: (at, normal, strength) => this.fudgeContact(at, normal, strength),
      eject: (e, ride, kept) => {
        this.ragdolls.launch(e, this.live(), ride, undefined, kept);
        if (ride) this.ragdolls.follow();
      },
      passenger: (car) => this.ragdolls.throwPassenger(car, VIP_LOOK),
      strike: (s) => this.ragdolls.throwFigure(s, this.live()),
      eyes: (at, turn) => this.ragdolls.keptEyes(at, turn),
      wheelEyes: (car, at, turn) => wheelEyes(this.cars[car]!, this.ragdolls.carDriverLook(car), at, turn),
      ride: (camera, wallDt, subject) => this.ragdolls.rideAlong && this.ragdolls.frameCamera(camera, wallDt, false, this.cars.indexOf(subject), false, this.view.lens, () => this.sceneSight(subject, true), 0, this.rideSolids) !== "none",
    });
  }

  /** The scratch list `drawnCars` rewrites in place. */
  private readonly drawnBuf: DeformableCar[] = [];

  /** What may fade, drawn after the doors it fades behind. */
  private readonly fadeDoors = new FadeDoors(() => [
    ...this.live().map((car) => car.group),
    this.wheels.group,
    ...this.lampBatch.meshes,
    ...this.partBatch.meshes,
    this.partBatch.looseWarm,
    this.seated.mesh,
    this.coverBatch.group,
    this.ragdolls.pickMesh,
    ...[this.openWorld.residentsDrawn() ?? []].flat(),
  ]);
  private readonly carFades = new CarFades(this.fadeDoors);
  private readonly partsOnCurb = new PartsOnCurb();
  private readonly carsOnStreet = new CarsOnStreet();
  private readonly dueIn = (car: number): number => this.race.respawnIn(car);

  protected override jumpIn(): number {
    return this.race.active && this.seat.mode === "drive" && !this.autoCamOn && !this.highlights.playing ? this.race.respawnIn(this.seat.carIndex) : Infinity;
  }

  /** Cars and dummies that come, go or are put elsewhere fade, on every machine that draws them. */
  private fadeFrame(wallDt: number): void {
    this.fadeDoors.begin();
    if (!this.race.active || this.highlights.playing) this.carFades.forget();
    else if (this.carFades.frame(this.live(), wallDt, this.camera.position, this.seat.mode === "drive" && !this.autoCamOn ? this.seat.carIndex : -1, this.dueIn)) this.blink();
    this.ragdolls.fadeFrame(wallDt, this.fadeDoors);
    if (this.showOpenWorld) this.openWorld.fadeFrame(wallDt, this.fadeDoors);
    this.fadeDoors.end();
  }

  /** The wrecks that have gone are put away: once the frame has given every car its own pose back, or that would stand them, whole again, where they were towed from. */
  private storeCleared(): void {
    const cars = this.live();
    for (let id = 0; id < cars.length; id++) if (this.carFades.isCleared(id)) this.storeTrafficCar(cars[id]!, id, true);
  }

  /** The cars the wheel, lamp and part batches draw (instanced, not meshes of the car): the field's, the podium's own while it stands (it hides the field), and the showcase's set in its scene. */
  private drawnCars(): readonly DeformableCar[] {
    const live = this.live();
    const stand = this.podium.cars();
    const set = this.showShowcase && this.showcase ? this.showcase.cars : NO_CARS;
    if (stand.length === 0 && set.length === 0) return live;
    const out = this.drawnBuf;
    out.length = 0;
    for (let i = 0; i < live.length; i++) out.push(live[i]!);
    for (let i = 0; i < stand.length; i++) out.push(stand[i]!);
    for (let i = 0; i < set.length; i++) out.push(set[i]!);
    return out;
  }

  private makePodium(): PodiumDirector {
    return new PodiumDirector({
      spot: () => this.race.podiumSpot(),
      carFor: (id, reuse) => {
        const racer = this.cars[id];
        if (!racer) return null;
        const type = { cls: carClass(racer), style: racer.style.id };
        if (reuse && reuse.group.userData.carIndex === id && reuse.style.id === type.style && carClass(reuse) === type.cls) return reuse;
        if (reuse) this.freeCar(reuse);
        return this.buildCar(id, type);
      },
      dress: (car) => this.dressCar(car),
      discard: (car) => this.freeCar(car),
      damageOf: (id) => this.race.endedDamage(id),
      scene: this.scene,
      jet: (x, y, z, startIn, runFor, power, color) => this.fountains.jets.jet(x, y, z, startIn, runFor, power, color),
    });
  }

  /**
   * The loop runs from here, but until `ready` it only reads input (keys, pad, the seat's follow → drive), so a
   * press during the warm-up still counts; it simulates and draws once every program is linked.
   */
  start(): void {
    this.last = performance.now();
    this.loopDraws = true;
    this.renderer.setAnimationLoop(this.tick);
  }

  /**
   * The page's loop stops: the bench draws its frames itself, and only once a setting is in force. So a warm-up stops waiting for
   * frames between its steps (`framesPass`): with the loop counted as drawing, an Ultra switch waited for frames nobody drew and the
   * bench never left that setting. `start` gives the loop back.
   */
  stop(): void {
    this.loopDraws = false;
    this.releaseFrameWaiters();
    this.renderer.setAnimationLoop(null);
  }

  dispose(): void {
    this.mouseLook.exit();
    for (const error of PAGE_ERRORS) window.removeEventListener(error, this.onPageError);
    this.disposed = true;
    this.releaseFrameWaiters();
    // The veil and the panel are the page's, and an engine built in this one's place knows nothing of them.
    this.dropVeil();
    this.stats?.dom.remove();
    this.renderer.setAnimationLoop(null);
    window.removeEventListener("keydown", this.onKey);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    this.pad.detach();
    this.detachShare();
    this.net.leave();
    this.view.detach();
    this.canvas.removeEventListener("pointerdown", this.onArmsDown);
    this.canvas.removeEventListener("pointermove", this.onArmsChord);
    this.canvas.removeEventListener("pointerup", this.onArmsUp);
    this.canvas.removeEventListener("pointercancel", this.onArmsUp);
    this.canvas.removeEventListener("contextmenu", this.onArmsMenu);
    this.resizeObs.disconnect();
    for (const car of this.cars) car.dispose();
    this.podium.dispose();
    this.paintScratches.dispose();
    this.openWorld.stop();
    this.race.dispose();
    this.labArt?.dispose();
    this.garage?.dispose();
    this.looks.dispose();
    this.rivals.dispose();
    for (const batch of [this.wheels, this.lampBatch, this.partBatch, this.seated, this.coverBatch, this.fadeDoors]) batch.dispose();
    this.tether.dispose();
    this.remoteCables.dispose();
    this.sparks.dispose();
    this.fountains.dispose();
    this.debris.dispose();
    this.cityCine.stop(false);
    this.cine.dispose();
    this.glassDots.dispose();
    this.smoke.dispose();
    this.ragdolls.dispose();
    this.lampLights.dispose();
    this.audio.dispose();
    this.cityVoice.dispose();
    this.playerShots.dispose();
    this.heldArt.dispose();
    this.remoteGuns.dispose();
    this.daylight?.dispose();
    this.envMap?.dispose();
    this.envMap = null;
    this.scene.environment = null;
    // Props, arena, barrier and track art have no dispose of their own: free whatever the scene still holds.
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Line)) return;
      o.geometry.dispose();
      for (const m of [o.material].flat() as THREE.Material[]) m.dispose();
    });
    if (this.webgpu === null) this.scene.clear();
    else for (const root of [this.scene, ...this.cars.map((car) => car.group)]) takeApart(root);
    const g = window as unknown as { __crush?: CrashEngine };
    if (g.__crush === this) delete g.__crush;
    const gl = glRendererOf(this.renderer)?.getContext();
    this.renderer.domElement.removeEventListener("webglcontextrestored", this.onContextRestored);
    if (this.webgpu !== null) void this.webgpu.dispose();
    else this.renderer.dispose();
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }


  /**
   * The adaptive quality and the pacer as the page booted them: the FX tier on its first tier, a new tier policy (`AutoFx`: its learned ceiling and climb streak), a new
   * detail governor at its start rung, Auto's render scale at its top rung (the quality knobs, the page's `?draw=`/`?scale=`/`?shadow=` arms included, stay as they are) and a pacer with nothing owed or learned
   * (`SimPacer.reset`). A bench loop runs every step in one page; each step starts from here,
   * so what an earlier step taught the policy, the governor or the pacer never decides a later one. Call it before `benchParts()`: the parts hold the governor.
   */
  resetAdaptiveQuality(): void {
    const desktop = this.deviceClass === "desktop";
    this.setFxTier(INITIAL_HUD.fxTier);
    this.autoFx = new AutoFx(this.deviceClass !== "software", true, desktop);
    this.detailGov = new DetailGovernor(desktop ? 0 : PHONE_LEVEL);
    this.detail.setLevel(this.detailGov.level);
    this.quality.restartAuto();
    this.pace.reset();
  }

  /** The transformer on `pole` goes up in sparks, a flash and a bang. */
  private transformerBlows(pole: Readonly<{ x: number; y: number; z: number }>): void {
    _p.set(pole.x, pole.y + POSTS.utilityPole.drum[0], pole.z);
    for (const side of [-1, 1]) this.sparks.poof(_p, _n.set(side, 0.4, 0), TRANSFORMER.sparks * this.fxDensity, TRANSFORMER.sparks);
    this.impactLight.position.copy(_p);
    this.impactLight.distance = TRANSFORMER.reach;
    this.impactLightLife = IMPACT_LIGHT_S;
    if (this.isHeard && _p.distanceTo(this.camera.position) < TRANSFORMER.heard) this.audio.shot("shotgun");
  }

  /** Fire and aim on the canvas (`OnFootArms`): the right button held aims; a left press fires at once while the mouse is captured (a free left click is the camera's `click`). */
  private readonly onArmsDown = (e: PointerEvent): void => {
    if (!this.onFoot.armed() || this.watchesOthers) return;
    if (e.button === 2) {
      this.aimedAt = e.timeStamp;
      this.onFoot.arms.aim(true);
    } else if (e.button === 0 && this.mouseLook.on) this.onFoot.arms.press();
    else if (e.button === 1 && this.onFoot.arms.weapon === "hook") this.tether.cut();
  };
  private readonly onArmsUp = (e: PointerEvent): void => {
    if (e.button === 2) {
      this.onFoot.arms.aim(false);
      // A click, not an aim: it calls off the hook's first end.
      if (e.type === "pointerup" && e.timeStamp - this.aimedAt < RIGHT_CLICK_MS) this.tether.letGo();
      this.aimedAt = -Infinity;
    } else if (e.button === 0) this.onFoot.arms.release();
  };
  /** A button that goes down or up while another is held is no `pointerdown` or `pointerup` but a move that names it: fire while he aims. And a move with the right button up ends an aim whose release went elsewhere (a panel, another window). */
  private readonly onArmsChord = (e: PointerEvent): void => {
    if (e.button >= 0) {
      if ((e.buttons & BUTTONS_BIT[e.button]!) !== 0) this.onArmsDown(e);
      else this.onArmsUp(e);
    } else if (this.aimedAt > -Infinity && (e.buttons & BUTTONS_BIT[2]) === 0) {
      this.aimedAt = -Infinity;
      this.onFoot.arms.aim(false);
    }
  };
  /** When (ms, the event's clock) the right button went down, while it is held: -Infinity with it up. */
  private aimedAt = -Infinity;
  private readonly onArmsMenu = (e: Event): void => {
    if (this.onFoot.armed()) e.preventDefault();
  };

  /** The canvas's place on the page as of its last resize (`cacheCanvasRect`), so a shot and the gun's pose read no layout. */
  private readonly canvasRect = { left: 0, top: 0, width: 0, height: 0 };

  /** Reads the canvas's rect once, where its size changes. */
  private cacheCanvasRect(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.canvasRect.left = rect.left;
    this.canvasRect.top = rect.top;
    this.canvasRect.width = rect.width;
    this.canvasRect.height = rect.height;
  }

  /** The ray a shot goes along: from the camera through the view's centre (`centre`, or no cursor over the canvas), else through the cursor. Reads the cached canvas rect. */
  private aimRay(centre: boolean, out: LookRay): void {
    const rect = this.canvasRect;
    const x = this.view.hoverX;
    const y = this.view.hoverY;
    if (centre || Number.isNaN(x) || Number.isNaN(y) || rect.width < 2 || rect.height < 2) {
      // The view's centre is the camera's own forward: no projection is read, so a canvas with no size (no aspect) still aims, and never along NaN.
      this.camera.getWorldPosition(_p);
      this.camera.getWorldDirection(_n);
    } else {
      this.ndc.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
      this.raycaster.setFromCamera(this.ndc, this.camera);
      _p.copy(this.raycaster.ray.origin);
      _n.copy(this.raycaster.ray.direction);
    }
    out.eyeX = _p.x;
    out.eyeY = _p.y;
    out.eyeZ = _p.z;
    out.dirX = _n.x;
    out.dirY = _n.y;
    out.dirZ = _n.z;
  }

  /** The player fired along `ray` and its farthest ray went `far` m: the flash, the tracer and the sound (what the shot did is `OpenWorldActs.shootBy`). */
  private shotFired(ray: LookRay, far: number): void {
    this.playerShots.fire(0, ray.eyeX + ray.dirX * far, ray.eyeY + ray.dirY * far, ray.eyeZ + ray.dirZ * far);
    this.openWorld.shotMade(ray.eyeX + ray.dirX * far, ray.eyeY + ray.dirY * far, ray.eyeZ + ray.dirZ * far);
    const weapon = this.onFoot.arms.weapon;
    if (this.isHeard && weapon !== "fists" && weapon !== "hook") this.audio.shot(weapon);
  }

  /** Where weapon `id` is in player `car`'s hand, and the way his forearm points (elbow to hand, a unit vector), when a dummy body carries him; false when he is drawn as a figure. */
  private bodyHand(car: number, id: number, hand: THREE.Vector3, forearm: THREE.Vector3): boolean {
    const slot = this.openWorld.playerSlot(car);
    return slot >= 0 && palmOf(this.ragdolls.pickMesh, slot, id, 0, hand) && forearmOf(this.ragdolls.pickMesh, slot, forearm);
  }

  /** What draws player `car`, his body's pool or the players' figures, and his row there. */
  private bodiesOf(car: number): Bodies {
    return this.openWorld.playerSlot(car) < 0 || this.openWorld.playerArms?.figured[car] === 1 ? this.openWorld.playerFigures : this.ragdolls.pickMesh;
  }

  private rowOf(car: number): number {
    return this.bodiesOf(car) === this.openWorld.playerFigures ? car : this.openWorld.playerSlot(car);
  }

  /** This player's hand put something at (x, y, z), threw it at there or took it from there: his record says so, with what is in his hand since. */
  private handAt(x: number, y: number, z: number): void {
    this.openWorld.armsHeld(this.onFoot.hands.held);
    this.openWorld.handAt(x, y, z);
  }

  /** What lay at `at` is in somebody's hand: it is there no more, the city's litter or one this machine keeps. False when nothing lay there. */
  private takeThing(at: THREE.Vector3): boolean {
    const kept = this.things.near(at.x, at.z, at.y - SAME_THING, at.y + SAME_THING, SAME_THING) >= 0;
    const litter = kept ? this.things.taken(at, SAME_THING) : this.openWorld.litterAt(at.x, at.z, SAME_THING, _lying) && Math.abs(_lying.y - at.y) < SAME_THING;
    if (litter) this.openWorld.unlittered(at.x, at.z);
    return kept || litter;
  }

  /** The small thing nearest (x, z) that somebody whose feet are at `feet` m reaches, into `out`. */
  private lyingNear(x: number, z: number, feet: number, out: LyingThing): boolean {
    const slot = this.things.near(x, z, feet + THING_LOW, feet + THING_HIGH, THING_REACH);
    // The bag of clubs first: litter on the sidewalk under its roof is out of his reach.
    if (slot < 0) return (this.openWorld.clubAt(x, z, THING_REACH, out) && isInReach(out.y, feet)) || (this.openWorld.litterAt(x, z, THING_REACH, out) && isInReach(out.y, feet));
    out.id = this.things.idOf(slot);
    this.things.spotOf(slot, _p);
    out.x = _p.x;
    out.y = _p.y;
    out.z = _p.z;
    return true;
  }

  /** The car whose top is right under (x, y, z), -1 for none. */
  private carUnder(x: number, y: number, z: number): number {
    _down.eyeX = x;
    _down.eyeY = y + OVER_CAR;
    _down.eyeZ = z;
    _down.dirX = 0;
    _down.dirY = -1;
    _down.dirZ = 0;
    this.pickCar(_down, DOWN_TO_CAR, _carUnder);
    return _carUnder.car;
  }

  /** The first dummy of the pool the ray meets within `range` m, not the walker of actor `actor` when that is this player (`DummyMesh.nearestHit`: what the raycaster would sort first, with no hit list). */
  private pickDoll(actor: number, ray: LookRay, range: number, out: DollPick): void {
    out.slot = -1;
    out.along = Infinity;
    const mesh = this.ragdolls.pickMesh;
    if (!mesh.layers.test(this.raycaster.layers)) return;
    this.raycaster.set(_p.set(ray.eyeX, ray.eyeY, ray.eyeZ), _n.set(ray.dirX, ray.dirY, ray.dirZ));
    mesh.nearestHit(this.raycaster.ray, this.raycaster.near, range, actor === this.ownCar() ? WALKER_SLOT : this.openWorld.playerSlot(actor), out, this.openWorld.posedSlots());
  }

  /** Where actor `actor` stands on foot and how he moves: this machine's player from his walker as the ragdoll world's last step has him (`dollMotion`: the kept torso and velocity, nothing made), every other player as the host has him (`OpenWorldDirector.playerPlace`). */
  private actorPlace(actor: number, out: ActorPlace): boolean {
    if (actor !== this.ownCar()) return this.openWorld.playerPlace(actor, out);
    if (!this.onFoot.flow.active || !this.ragdolls.dollMotion(WALKER_SLOT, _actorMotion)) return false;
    out.x = _actorMotion.x;
    out.y = _actorMotion.y;
    out.z = _actorMotion.z;
    out.heading = this.ragdolls.walker.pointing;
    out.velocityX = _actorMotion.vx;
    out.velocityZ = _actorMotion.vz;
    return true;
  }

  /** The car its player left on foot, unless another player has the wheel of it now. */
  private awayCar(): number {
    const away = this.onFoot.away;
    return away >= 0 && this.desk.table.driverOf(away) < 0 ? away : -1;
  }

  /** Whoever of the city's sits in a car, as the seats ask about him. A guest's own car is his, whatever he has heard of it. */
  private cityWheel(): CityWheel {
    const world = this.openWorld;
    return {
      driven: (car) => world.cityDrives(car) && !(this.net.client && car === this.drivenCar()),
      riders: (car) => world.cityRiders(car),
      nerve: (car, out) => world.driverNerve(car, out),
      crew: (car, actor) => world.crewSays(car, actor),
      threat: (actor) => this.isThreat(actor),
      putOut: (car, seat, how) => world.putOut(car, seat, how),
      behave: (car, manner, seconds) => world.behaveDriver(car, manner, seconds),
      shove: (actor, dirX, dirZ) => this.strikeActor(actor, dirX, dirZ, false),
      crime: (actor, car, seat) => world.carCrime(actor, car, seat),
      copSees: (x, z) => world.copSees(x, z),
      goFor: (resident, x, z, reach) => world.goFor(resident, x, z, reach),
    };
  }

  /** Player `actor` has a gun in his hand, or did harm lately. */
  private isThreat(actor: number): boolean {
    const own = actor === this.ownCar();
    return gunAt(own ? this.onFoot.hands.held : this.openWorld.playerHolds(actor)) !== null || (own ? this.openWorld.didHarm : this.openWorld.harmedBy(actor));
  }

  /** Whether car `car` has nobody in it that this player may take: the traffic says so for the host and solo; a guest, who has no traffic, takes the car he drives or left and one his host says is empty, and the host has the last word. */
  private canTakeCar(car: number): boolean {
    if (!this.net.client) return this.openWorld.canEnter(car);
    return car === this.drivenCar() || this.openWorld.carIsEmpty(car);
  }

  /** The player at the wheel of car `car`: who the seat table says in the open world (the car this player drove and left is still his), else (a lobby, a race) the player whose own car it is. */
  private driverActor(car: number): number {
    if (!this.showOpenWorld) return car;
    const driver = this.desk.table.driverOf(car);
    return driver >= 0 || car !== this.drivenCar() ? driver : this.ownCar();
  }

  /** Host: guest `actor`'s reset. In the open world he is at the wheel of his car, fresh on the road nearest where he drives or stands on foot; one who has just joined, and any other lobby's: at its spawn. */
  private resetPeer(actor: number): void {
    if (!this.showOpenWorld) {
      this.race.resetLobbyCar(actor);
      return;
    }
    const driving = this.desk.table.seatOf(actor) === SEAT_DRIVER;
    const afoot = this.openWorld.playerPlace(actor, _actorSpot);
    const car = this.desk.respawned(actor, true);
    // A passenger, or others drive every car that is his and none is spare.
    if (car < 0) return;
    this.openWorld.giveGrace(actor);
    const body = this.live()[car]!;
    // Thrown out and not yet heard on foot: he is by his car. Only one who has just joined is not in `netSeats` yet.
    const byCar = driving || (!afoot && this.netSeats.has(actor));
    const { x, z } = byCar ? body.group.position : _actorSpot;
    if (!(byCar || afoot) || !this.race.placeNear(car, x, z, byCar ? body.yaw : _actorSpot.heading)) this.race.resetLobbyCar(car);
  }

  /** The room's Reset scene in the open world: the host's car and every driving guest's fresh near where each is, and every prop whose spot is clear then stands again; the city, its clock and its seed run on, and nobody is taken out of what he does. */
  private resetRoom(): void {
    this.playerReset();
    for (const actor of this.netSeats.keys()) if (this.desk.table.seatOf(actor) === SEAT_DRIVER) this.resetPeer(actor);
    this.race.mendAll();
  }

  /** This player leaves his open-world room and stays in the city: the open world is a solo scene again, the other players' cars gone with them. */
  private keepCity(): void {
    this.sceneId = "openworld";
    if (this.net.client) this.keepOwnCar();
    else this.sendPeersAway();
    this.emitHud();
  }

  /** A guest leaves: the car he drives, sits in or last drove becomes car 0, the solo player's own, simulated from here on, and the host's others are out of play until the city's own traffic takes their slots. */
  private keepOwnCar(): void {
    const { cars } = this;
    const kept = this.onFoot.keptCar;
    const mine = kept < this.carCount && cars[kept] !== undefined ? kept : 0;
    this.openWorld.leaveRoom();
    this.loads.leaveRoom();
    this.tether.clear();
    // Both before the swap: a car is dressed by the slot it is in.
    this.dropLooks();
    this.race.takeOver(mine);
    const own = cars[mine]!;
    const first = cars[0]!;
    cars[mine] = first;
    cars[0] = own;
    first.group.userData.carIndex = mine;
    own.group.userData.carIndex = 0;
    this.race.adoptCar(0);
    this.adoptedCar = null;
    this.onFoot.leaveRoom();
    const { phase } = this.onFoot.flow;
    this.desk.leaveRoom(phase === "inCar" || phase === "entering");
    this.ensureCars(1);
    this.ejection.reset();
    this.restartCrash();
  }

  /** A host closes his room: each other player's seat is free and his cars, his own and the one he last drove, are put away; one the host sits in, left or has before his eyes stays, and as its passenger he takes the wheel. */
  private sendPeersAway(): void {
    const { desk } = this;
    for (let actor = 1; actor < MAX_CARS; actor++) {
      const last = desk.lastDrivenBy(actor);
      if (last < 0) continue;
      desk.table.leave(actor);
      for (const id of [actor, last]) {
        const car = this.live()[id];
        if (!car || id === desk.myCar() || id === this.drivenCar() || id === this.onFoot.flow.car) continue;
        const { x, z } = car.group.position;
        if (!this.openWorld.sight.near(x, z, KERB_BESIDE) && !this.openWorld.sight.seen(x, z, SIGHT_RADIUS)) this.storeTrafficCar(car, id);
      }
    }
    if (desk.mySeat() > SEAT_DRIVER) desk.getIn(this.ownCar(), desk.myCar());
  }

  /** A civilian's swing fells this player's walker, pushed along (dirX, dirZ). */
  private strikeOwnWalker(dirX: number, dirZ: number): void {
    if (!this.ragdolls.walkerTorso(_p)) return;
    this.ragdolls.strikeWalker(WALKER_SLOT, _p, _n.set(dirX, PUNCH_LIFT, dirZ).normalize(), PUNCH_SPEED);
  }

  /** A blow and a stagger on this player's walker, pushed along (dirX, dirZ), that does not fell him. */
  private staggerOwnWalker(dirX: number, dirZ: number): void {
    if (!this.ragdolls.walkerTorso(_p)) return;
    this.ragdolls.blowWalker(WALKER_SLOT, _p, _n.set(dirX, PUNCH_LIFT, dirZ).normalize(), PUNCH_SPEED);
    this.ragdolls.staggerWalker(WALKER_SLOT, 0.5);
  }

  /** Another player's punch lands on player `victim`. This machine's own walker takes it here; another player's walker is his own machine's, so the blow rides the host's record of him: one that fells him as a strike with its launch, a lighter one as a stagger (`OpenWorldDirector.strikePlayer`, `staggerPlayer`). */
  private strikeActor(victim: number, dirX: number, dirZ: number, knockedOut: boolean): void {
    if (victim !== this.ownCar()) {
      if (knockedOut) {
        _n.set(dirX, PUNCH_LIFT, dirZ).normalize().multiplyScalar(PUNCH_SPEED);
        this.openWorld.strikePlayer(victim, _n.x, _n.y, _n.z);
      } else this.openWorld.staggerPlayer(victim, dirX, dirZ);
      return;
    }
    if (knockedOut) this.strikeOwnWalker(dirX, dirZ);
    else this.staggerOwnWalker(dirX, dirZ);
  }

  /** The city's one lawn chair as `SavedSpot` handles it: its number is the course's, read anew with each. */
  private chairPorts(): ChairPorts {
    const { race, ragdolls } = this;
    let props: typeof race.props | null = null;
    let chair = -1;
    return {
      get index() {
        if (props !== race.props) {
          props = race.props;
          chair = props.findIndex(({ prefab }) => prefab === PREFAB.lawnChair);
        }
        return chair;
      },
      isHeld: (index) => race.isHeld(index),
      isTakenAway: (index) => race.isTakenAway(index),
      isOff: (index) => race.propKnocked(index),
      takeAway: (index) => {
        race.takeProp(index);
        race.takeAway(index);
      },
      lies: (index, pose) => ragdolls.propRests(index, pose),
      stand: (index, x, z, yaw) => {
        race.mend(index, false);
        race.takeProp(index);
        this.loads.stand(index, _p.set(x, activeGround().heightAt(x, z) + ragdolls.propHalfHeight(index), z), yaw + FRONT_TURN);
      },
      isCarNear: (x, z, metres) => race.carNear(-1, x, z, metres),
    };
  }

  /** The first live car the ray meets within `range` m, and the glass pane hit (null: the body): the hit three's raycaster sorts first (`RayNearest`). */
  private pickCar(ray: LookRay, range: number, out: CarPick): void {
    out.car = -1;
    out.along = Infinity;
    out.pane = null;
    out.isPaint = false;
    this.raycaster.set(_p.set(ray.eyeX, ray.eyeY, ray.eyeZ), _n.set(ray.dirX, ray.dirY, ray.dirZ));
    this.raycaster.far = range;
    const cars = this.live();
    _carGroups.length = cars.length;
    for (let at = 0; at < cars.length; at++) {
      cars[at]!.poseNow();
      _carGroups[at] = cars[at]!.group;
    }
    _carHit.find(this.raycaster, _carGroups);
    this.raycaster.far = Infinity;
    for (let o: THREE.Object3D | null = _carHit.object; o; o = o.parent) {
      const index: unknown = o.userData.carIndex;
      if (typeof index !== "number" || index < 0 || index >= this.carCount) continue;
      out.car = index;
      out.x = _carHit.point.x;
      out.y = _carHit.point.y;
      out.z = _carHit.point.z;
      out.along = _carHit.distance;
      const panes = cars[index]!.glassPanes;
      for (let at = 0; at < panes.length && out.pane === null; at++) if (panes[at]!.mesh === _carHit.object) out.pane = panes[at]!.name;
      // Whatever draws scratches draws a dent; the point is read off the very triangle met, so it is right on an open door and a crushed hood.
      const met = _carHit.object;
      out.isPaint = met instanceof THREE.Mesh && !Array.isArray(met.material) && scratchStateOf(met.material) !== undefined;
      if (out.isPaint && !_carHit.attributeAt(REST_POSITION, out.rest)) cars[index]!.restPointOf(_carHit.point, out.rest);
      if (out.pane !== null) out.spot = _carHit.attributeAt("uv", _n) ? crackSpot(_n.x, _n.y) : CRACK_CENTRE;
      break;
    }
    // The hit holds a mesh: let it go until the next shot.
    _carHit.release();
  }

  /** A shot strikes the dummy in pool slot `slot` at (x, y, z) along the ray, as a showcase click strikes one. */
  private strikeDoll(slot: number, x: number, y: number, z: number, ray: LookRay, speed: number): void {
    // It met him where he is drawn: on a sidewalk that is higher than his body is.
    _p.set(x, y - this.ragdolls.pickMesh.raised(slot), z);
    _n.set(ray.dirX, ray.dirY, ray.dirZ);
    // A walker is felled as a showcase click fells one; a dummy already limp takes the blow alone.
    if (this.ragdolls.walkers[slot]?.active) this.ragdolls.strikeWalker(slot, _p, _n, speed);
    else this.ragdolls.blowWalker(slot, _p, _n, speed);
  }

  /** The radio's lamp shines through the crash's flash, dark between crashes, as one light more would relink every lit shader; a crash anywhere puts it out for the flash's third of a second. */
  private lightWorkLamp(): void {
    const lamp = this.showOpenWorld ? this.openWorld.litWorkLamp() : null;
    this.impactLight.intensity = lamp === null ? 0 : WORK_LAMP.intensity;
    if (lamp === null) return;
    this.impactLight.position.set(lamp.x, lamp.y, lamp.z);
    this.impactLight.distance = WORK_LAMP.reach;
  }

  /** Once a frame: the gun laid in the player's right hand (part 5, the one the ARM_R / ELBOW_R motors drive) with its barrel at what his aim is on (or on the lay of his last shot while its flash shows), and the tip the tracers start from; hidden with no gun in hand. */
  private poseHandGun(dt: number): void {
    const { arms, hands, interact, cell } = this.onFoot;
    this.openWorld.armsHeld(hands.held);
    const { walker } = this.ragdolls;
    const leaps = walker.state === "leap";
    if (cell.index >= 0) this.openWorld.ownDoes(DOING.cell, cell.index);
    else this.openWorld.ownDoes(leaps ? DOING.leap : interact.does(), leaps ? walker.leap.word : interact.at);
    const held = this.onFoot.armed() && arms.heldOut() && interact.figure() === null;
    this.gunPosed = held;
    this.handGuns.model(arms.weapon).visible = held;
    if (!held) return;
    palmOf(this.ragdolls.pickMesh, WALKER_SLOT, hands.held, 0, _hand);
    this.aimRay(this.onFoot.aimsAtCentre(), _gunAim);
    this.handGuns.dt = dt;
    this.handGuns.pose(arms.weapon, _hand, _gunAim);
  }

  /** The small thing in his own hand as he is drawn, his figure's or his walker's, into `out`; false while neither shows it. */
  private poseOwnThing(out: THREE.Matrix4): boolean {
    const { hands, interact } = this.onFoot;
    if (!hands.full || !this.onFoot.armed()) return false;
    const figure = interact.figure();
    _holder.use = hands.use;
    _holder.left = hands.leftShare;
    _holder.atBall = figure === null && this.ragdolls.walker.isAtBall;
    if (figure === null) {
      this.ragdolls.walker.facesInto(_holder);
      return poseHeld(this.ragdolls.pickMesh, WALKER_SLOT, hands.held, _holder, out);
    }
    if (this.onFoot.footView === "first") return false;
    _holder.yaw = figure.yaw;
    return poseHeld(this.openWorld.playerFigures, this.ownCar(), hands.held, _holder, out);
  }

  /** Where load `id` between player `car`'s hands has its middle: his body's hands, his figure's, else ahead of where his record has him; and it is turned as he is. */
  private playerLoadHands(car: number, { at, turn }: HeldPose, id: number): boolean {
    const arms = this.openWorld.playerArms;
    if (arms === null || arms.armsSeen[car] === 0) return false;
    const place = arms.armsPlace[car]!;
    turn.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, place.heading);
    const slot = this.openWorld.playerSlot(car);
    if (slot >= 0) palmOf(this.ragdolls.pickMesh, slot, id, place.heading, at);
    else if (!palmOf(this.openWorld.playerFigures, car, id, place.heading, at)) at.set(place.x + LOAD_AHEAD * detSin(place.heading), place.y, place.z + LOAD_AHEAD * detCos(place.heading));
    return true;
  }

  /** Once a frame, after every body and figure is posed: what each hand holds, and what hands have let go of. */
  private poseThings(dt: number): void {
    const { heldArt, things } = this;
    turnScreens(dt);
    heldArt.begin();
    this.remoteHands.frame(this.showOpenWorld ? this.openWorld.playerArms : null, heldArt);
    if (this.showOpenWorld) {
      if (this.poseOwnThing(_heldAt)) heldArt.add(this.onFoot.hands.held, _heldAt);
      const poses = this.openWorld.city?.poses;
      for (let resident = 0; poses !== undefined && resident < poses.count; resident++) {
        if (this.openWorld.heldBy(resident, this.ragdolls.pickMesh, _heldAt)) heldArt.add(poses.held[resident]!, _heldAt, resident);
        if (this.openWorld.ballOf(resident, this.ragdolls.pickMesh, _heldAt, _thrownTo)) heldArt.add(HELD.baseball, _heldAt);
        if (this.openWorld.drawnAtTable(resident, _p)) heldArt.setTable(poses, resident);
      }
      things.dt = dt;
      things.frame(heldArt);
    } else things.clear();
    heldArt.end();
  }

  /** A shot is fired at (x, y, z): the gun in the player's hand is laid straight at it (`HandGuns.layOn`) and `out` is its tip, where the shot and its tracer start; false while no gun is in his hand. */
  private layGun(x: number, y: number, z: number, out: { x: number; y: number; z: number }): boolean {
    if (!this.gunPosed) return false;
    palmOf(this.ragdolls.pickMesh, WALKER_SLOT, this.onFoot.hands.held, 0, _hand);
    if (!this.handGuns.layOn(this.onFoot.arms.weapon, _hand, x, y, z)) return false;
    const muzzles = this.playerShots.muzzles;
    out.x = muzzles[0]!;
    out.y = muzzles[1]!;
    out.z = muzzles[2]!;
    return true;
  }

  /**
   * The browser gave the context back: the timer's queries, the PMREM environments (the studio's; Ultra's sky with its handle) and every
   * program's link went with the old one, and the load windows counted frames that drew nothing.
   */
  private readonly onContextRestored = (): void => {
    this.cine.contextRestored();
    this.autoFx.restart();
    this.detailGov.restart();
    this.quality.scaleGov.restart();
    const ultra = this.cine.tier === "ultra";
    if (this.cine.ultra) {
      if (ultra) this.cine.setTier("high");
      this.cine.ultra.dispose();
      this.cine.ultra = null;
    }
    void this.attachStudioEnv().then(() => {
      if (ultra) this.setFxTier("ultra");
    });
    this.queueWarm();
  };

  /** The frame under way is the boot's own (`layOut`): it makes the scene's things and draws nothing. */
  private layingOut = false;

  /** The beat under way is one of a fast frame's that are not drawn: it leaves out what only a picture, an ear or the HUD would read. */
  private isUnseen = false;
  /** Seconds of the city since the last drawn beat, this one's in it, while time runs fast: what the drawn beat moves the picture on by. 0: every frame is drawn. */
  private sinceDrawn = 0;

  /** One frame of the page while the city runs faster than the clock (`FastTime`): whole beats, the last one drawn. */
  private fastFrame(now: number): void {
    const wallS = Math.min(Math.max(0, (now - this.last) / 1000), 0.1);
    if (!this.fast.isDue(wallS, this.speed)) return;
    this.last = now;
    this.eyeDt = wallS;
    this.advanceDt = BEAT_S;
    try {
      this.fast.frame(wallS, this.speed, wallMs, this.beat);
    } finally {
      this.isUnseen = this.skipDraw = false;
      this.eyeDt = this.advanceDt = null;
      this.sinceDrawn = 0;
    }
  }

  private readonly beat = (isDrawn: boolean): void => {
    this.isUnseen = this.skipDraw = !isDrawn;
    this.sinceDrawn += BEAT_S;
    this.frame(this.last);
  };

  private tick = (now: number): void => {
    if (this.disposed) return;
    try {
      this.takeInHand();
      if (this.speed > 1 && this.playing && !this.warming && !this.net.inRoom && !this.highlights.playing && this.sceneFade.pending === null) this.fastFrame(now);
      else this.frame(now);
    } catch (err) {
      console.error("Crush Stream tick failed", err);
      this.moments.fail(err);
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
      this.partsOnCurb.takeBack();
      this.carFades.takeBack(this.live());
      this.carsOnStreet.takeBack(this.live());
      this.blend.restore();
    }
  };

  protected tickInner(now: number): void {
    if (this.disposed) return;
    const t0 = performance.now();
    lapPart(PART.rest);
    // The first rAF stamp can predate `start()`'s performance.now(): a negative dt froze the sim for seconds.
    const wallDt = Math.min(this.advanceDt ?? Math.max(0, (now - this.last) / 1000), 0.1);
    this.last = now;
    const { isUnseen } = this;
    const eyeDt = this.eyeDt ?? wallDt;
    const cityDt = this.sinceDrawn || wallDt;
    if (eyeDt > 1e-4 && !isUnseen) {
      const inst = 1 / eyeDt;
      this.fps = this.fps > 1 ? this.fps * 0.85 + inst * 0.15 : inst;
    }
    this.followTime();
    // A fast frame's buttons are held for its own seconds, once, not for each of its beats'.
    this.pollInput(this.eyeDt === null ? wallDt : this.sinceDrawn === BEAT_S ? eyeDt : 0);
    lapPart(PART.input);
    if (this.warming && !this.layingOut) return;
    this.stepSceneFade(wallDt);
    if (!isUnseen) this.fxFrame(wallDt, this.pace.lost);
    this.weatherFrame(wallDt);
    // The rivals' sprays are drawn as fine as the FX tier allows (`RIVAL_SPRAY_SCALE`): a tier change, the player's pick or the auto tier's, dresses the cars again.
    if (this.rivals.useTier(this.cine.tier, this.deviceClass)) for (let i = 0; i < this.cars.length; i++) this.dressCar(this.cars[i]!);
    // The new scene's sim waits behind the transition's black (a slow first-use warm-up would play its opening unseen).
    // Local presentation only: a netplay session or the results replay owns time, so they never wait.
    const held = this.layingOut || (this.sceneFade.holding && !this.net.inRoom && !this.highlights.playing);

    // The results reel lives until its race is left or the next one sets up (a client's host may start it). Not "until
    // the phase leaves finished": a client's race state comes 5 times a second, unreliably, so the host's reel (reliable,
    // sent at the finish) can land while it still reads "racing" (measured: stopped 106 ms after it arrived).
    const p = this.race.phase;
    if (this.highlights.hasReel && (!this.race.active || p === null || p === "grid" || p === "countdown")) this.stopReel();
    // The sim hears the dummies' world (a worker) at a fixed frame: it does not run one until the answer it is to hear is in. Read before the step posts to the worker: the audio feed's clock runs only on frames the sim stepped.
    // A pause stops the director's frame below, so the wheel is dropped here.
    if (!this.onFootOffered()) this.onFoot.arms.shutWheel();
    const stepping = this.playing && !held && !this.ragdolls.waiting;
    let simDt = 0;
    let reelDt: number | null = null;
    if (stepping) {
      this.elapsedWall += wallDt;
      reelDt = this.highlights.frame(now / 1000);
      this.reelFrame(reelDt !== null);
      const cars = this.live();
      if (reelDt !== null) simDt = reelDt;
      else {
        // A netplay client mirrors the host's phase and slow-mo (`net.frame`) instead of running its own.
        if (!this.net.client) this.maybePreSlowmo(wallDt);
        this.slowForPile(wallDt);
        easeTimeScale(this.clock, wallDt);
        simDt = wallDt * this.clock.timeScale * this.cine.timeWarp;
        if (this.net.client) this.easeGridRevs(simDt);
        if (!this.net.client) {
          let fineNeeded = false;
          for (let i = 0; i < cars.length; i++) if (cars[i]!.deform.massActive && cars[i]!.deform.crushing) fineNeeded = true;
          lapPart(PART.rest);
          this.pace.run(simDt, this.clock.timeScale * this.cine.timeWarp, sliceSpeed(cars), fineNeeded, performance.now() + PACE_BUDGET_MS, this.slice);
          lapPart(PART.sim);
        }
      }
      this.stepEdge();
      lapPart(PART.rest);
      if (!isUnseen) this.scheduleSkins(cars);
      // A client skins its cars as it draws the host's snapshots (`drawNetSkin`, a few a frame, on the LoD set above); the reel's replay (a client's too) skins its own cars, the hidden ones wait.
      if (!isUnseen && (reelDt !== null || !this.net.client)) {
        for (let i = 0; i < cars.length; i++) {
          const car = cars[i]!;
          if (reelDt !== null || this.showStack ? car.group.visible : !this.rigScene || car === this.carA) {
            car.updateSkin();
            if (car.deform.skinnedThisFrame) countPart(COUNT.skinnedCars, 1);
          }
        }
      }
      lapPart(PART.skin);
      // The reel's skins and parts were written after `ClipSim.present`: draw them at the frame's time too.
      if (reelDt !== null) this.blend.refresh();
      if (reelDt === null && !this.net.client) this.updatePhase(wallDt);
      if (this.showStack) this.stepStack(); else if (this.showPistons && this.looping) this.stepPistonLoop(wallDt);
      if (reelDt === null && this.clock.phase !== "approach") {
        lapPart(PART.rest);
        this.emitContactFx();
        lapPart(PART.fx);
      }
      if (this.impactLightLife > 0) {
        this.impactLightLife -= wallDt;
        this.impactLight.intensity = Math.max(0, this.impactLightLife * 90);
      } else this.lightWorkLamp();
      this.shakeOnHits();
      this.view.trauma = Math.max(0, this.view.trauma - wallDt * SHAKE_DECAY_PER_S);
      if (this.barrierUp) this.barrier.step(simDt);
      const fxDt = isUnseen ? 0 : this.sinceDrawn || simDt;
      const street = this.showOpenWorld ? this.drawnFloor : null;
      setDrawnStreet(street);
      this.debris.floor = this.glassDots.floor = this.ragdolls.drawnFloor = street;
      this.ragdolls.people.rooms.value = this.showOpenWorld ? this.roomLights.value : null;
      this.ragdolls.people.begin(wallDt);
      // The bits land on the ground and the cars' tops of the world this frame stepped, the replay's while a clip plays (`landOn`).
      armTops(this.highlights.surfaces ?? this.world.surfaces);
      lapPart(PART.rest);
      if (!isUnseen) {
        this.debris.update(fxDt);
        this.sparks.update(fxDt);
        this.playerShots.update(fxDt);
        this.poseHandGun(fxDt);
        this.glassDots.update(fxDt);
      }
      armTops(null);
      lapPart(PART.fx);
      if (this.race.active) this.race.foliageFrame(cars, fxDt, this.fxDensity);
      const water = this.race.active ? this.race.hydrants : null;
      if (water?.active) water.frame(fxDt, this.camera.matrixWorld.elements, FOUNTAIN_TIER[this.cine.tier].spray * this.fxDensity, this.stage.smokeShade);
      lapPart(PART.scenery);
      this.fountains.setLook(this.cine.tier, this.fxDensity);
      if (!isUnseen) {
        this.fountains.update(fxDt);
        this.smoke.update(fxDt);
      }
      lapPart(PART.fx);
      const sandbox = !this.race.active && !this.derbyMode;
      // Who the drivers look like: the clip on screen's race, else this race's, this derby round's, or this run's scene seed.
      this.ragdolls.lookSeed = this.highlights.look ?? (this.race.active ? this.race.look : this.derbyMode ? this.derbyRound : this.sceneSeed);
      this.desk.frame(wallDt);
      this.onFoot.frame(wallDt);
      this.riders.refresh(this.showOpenWorld ? this.desk.table : NOBODY_SEATED, wallDt, this.onFoot.active ? this.ownCar() : -1);
      if (this.showShowcase) this.showcase!.step(wallDt);
      // Hair, cloth and flesh go at the presented rate: the eased slow-mo and warp (smooth), or the reel's own step against the wall (a clip's speed).
      if (!isUnseen) figureFrame(eyeDt, presentedRate(reelDt, wallDt, this.clock.timeScale, this.cine.timeWarp), this.camera);
      // A clip's own hits ride its record (`ClipPartHit`): its replayed dummies' world strikes nothing.
      lapPart(PART.rest);
      // A reel hides the cars of its other clips where those left them: they are no bodies to the clip on screen.
      this.ragdolls.drawnOnly = reelDt !== null;
      this.ragdolls.gateProps(this.showOpenWorld);
      const live = !this.net.client && reelDt === null;
      // A frame the pacer cut moved the cars less than its own time: while somebody thrown flies among them the dummies' world goes no further than they did. With nobody thrown it keeps the frame's, so a player on foot walks at his own pace.
      this.ragdolls.update(live && this.ragdolls.thrownMoving ? this.pace.drawn : simDt, cars, live, sandbox, this.barrierUp ? this.barrier.group : null);
      this.onFoot.interact.follow(wallDt);
      lapPart(PART.ragdoll);
      for (let i = 0; i < cars.length; i++) {
        const car = cars[i]!;
        if (reelDt !== null && !car.group.visible) continue;
        const burns = this.smokeLeft[i] ?? 0;
        this.smokeLeft[i] = Math.max(0, burns - fxDt);
        if (!car.deform.drivetrainAlive) {
          // On the effects' own clock: a slow-mo that held the smoke still while puffs went on being born piled them into a ball.
          this.deadSmokeAcc[i] = (this.deadSmokeAcc[i] ?? 0) + fxDt;
          if (this.deadSmokeAcc[i]! > DEAD_PUFF_S) {
            this.deadSmokeAcc[i] = 0;
            this.puffDeadEngine(car);
          }
        } else if (burns > 0) {
          // One puff each 1/SMOKE_PUFF_HZ seconds, whatever the refresh rate.
          this.deadSmokeAcc[i] = (this.deadSmokeAcc[i] ?? 0) + fxDt;
          for (; this.deadSmokeAcc[i]! >= 1 / SMOKE_PUFF_HZ; this.deadSmokeAcc[i]! -= 1 / SMOKE_PUFF_HZ) this.puffEngine(car);
        } else if (damageStage(car) === "limping") {
          // A limping engine trails a thin thread, half the dead engine's rate.
          this.deadSmokeAcc[i] = (this.deadSmokeAcc[i] ?? 0) + fxDt;
          if (this.deadSmokeAcc[i]! > LIMP_PUFF_S) {
            this.deadSmokeAcc[i] = 0;
            this.puffDeadEngine(car, LIMP_PUFF_S);
          }
        }
      }
      if (this.trace.due(wallDt, this.captureTrace)) this.trace.sample(this.traceSetup(), cars, this.traceClock());
      this.stepDerby(simDt);
      this.seat.step(simDt);
      const watched = this.watchedCar();
      this.cine.update(wallDt, simDt, cars, this.followedCar(), this.seat.mode === "drive", this.net.client, this.boostZoom && this.clock.timeScale > BOOST_ZOOM_RATE ? watched : null, watched);
      lapPart(PART.fx);
      if (this.derbyMode) {
        const boosts = this.derby.consumeBoosts();
        for (let k = 0; k < boosts.length; k++) this.takedownBoost(boosts[k]!);
      }
    }

    // Paused or not: a paused host keeps serving its (frozen) world, so clients never think it is gone.
    this.net.frame(wallDt);
    // The reel's replay presents its own steps through the same blend (`ClipSim.present`, before the skins above): the world's pace has no step to show.
    if (!this.highlights.playing && !isUnseen) this.blend.present(this.live(), this.pace.alpha);
    if (stepping) this.wheelFrame(simDt, reelDt);
    if (this.race.active) {
      lapPart(PART.rest);
      this.race.frame(this.playing && !held ? wallDt : 0, this.highlights.people, this.pace.alpha);
      lapPart(PART.scenery);
      // A reel plays a clip, not the race: its finish is not this race's last lap.
      if (!this.highlights.playing) {
        const car = this.followedCar() ? this.seat.carIndex : this.race.self;
        this.fountains.raceFrame(this.race, car, this.cars[car]?.velocity.length() ?? 0);
      }
    } else if (this.showRange && !this.highlights.playing) {
      // The Range's jets lead car A (the player's in a minigame) up the run-up to the lip: its presented place, before the throw.
      const car = this.carA;
      this.fountains.runUpFrame(this.minigameMode, car.group.position.x, Math.max(0, car.velocity.x));
    }
    const focus = this.highlights.playing ? this.highlights.focus() : null;
    lapPart(PART.rest);
    const simRate = stepping ? this.clock.timeScale * this.cine.timeWarp : 0;
    this.view.drive.land.rate = simRate;
    FIGURE_TIME.walk = stepping ? FIGURE_TIME.scale : 0;
    this.standCars(stepping ? simDt : 0);
    if (!isUnseen) {
      // A camera that follows somebody keeps his time; the free one is the viewer's own.
      this.view.handDt = this.eyeDt;
      this.updateCamera(this.view.flying ? eyeDt : cityDt);
      // Shaped for the camera this frame is drawn with, paused too.
      this.sparks.face(this.camera);
      this.smoke.face(this.camera);
      this.cine.tyreSmoke.face(this.camera);
    }
    if (focus || this.race.active) this.race.followSun(focus?.group.position ?? this.shadeFocus());
    lapPart(PART.camera);
    this.openWorld.mindsSetting = this.minds;
    this.openWorld.weatherSetting = this.weather;
    this.openWorld.passersHaveBodies = this.speed <= WATCHES_ABOVE;
    this.openWorld.thoughts.show(this.showThoughts, this.showSociety, this.peopleStat);
    this.openWorld.frame(wallDt, !isUnseen, cityDt, eyeDt);
    if (!isUnseen) {
      this.hearRadio(eyeDt);
      this.cityMap.frame(eyeDt);
      this.cine.post.senses = this.cityMap.sense;
    }
    if (this.showGarage) this.garage?.frame(wallDt);
    if (this.showLastTen) this.moments.note(this.elapsedWall, this.readMoment);
    if (!isUnseen) this.poseThings(cityDt);
    this.onFoot.hands.load.pose(wallDt);
    if (this.showOpenWorld && !this.highlights.playing) this.loads.frame(wallDt);
    this.tether.frame(wallDt);
    this.remoteGuns.dt = wallDt;
    this.remoteGuns.eyeX = this.camera.position.x;
    this.remoteGuns.eyeZ = this.camera.position.z;
    this.remoteGuns.frame(this.openWorld.playerArms);
    this.remoteCables.frame(this.openWorld.cableFrame(), this.live(), this.camera, this.openWorld.peopleShared, this.openWorld.peopleCapacity, this.onFoot.flow.active && this.bodyHost.motion(WALKER_SLOT, _ownMotion) ? _ownMotion : null, this.drivenCar());
    lapPart(PART.scenery);
    this.rumbleFrame(this.playing && !held ? wallDt : 0);
    lapPart(PART.rest);
    if (isUnseen) {
      this.storeCleared();
      return;
    }
    this.flushVisibleSkins();
    lapPart(PART.skin);
    this.paintScratches.frame(this.drawnCars(), wallDt, this.camera.position, this.highlights.playing ? focus : this.followedCar());
    this.paintScratches.flush(this.glOrNull);
    lapPart(PART.paint);
    this.detail.update(this.cars, this.camera, this.followedCar(), this.highlights.playing ? this.highlights.focus() : null);
    this.lampLights.night = this.stage.night;
    this.lampLights.reach = this.showOpenWorld ? STREET_REACH : HEAD.distance;
    this.showcase?.art.setNight(this.stage.night);
    lapPart(PART.rest);
    // The lamps' light and the picture have the cars where the street is drawn, until the picture is done.
    this.carsOnStreet.lend(this.live());
    this.lampLights.update(this.showShowcase ? this.drawnCars() : this.live(), this.camera, this.followedCar(), performance.now() / 1000, this.highlights.playing ? this.highlights.cars() : undefined, eyeDt);
    lapPart(PART.scenery);
    if (this.isHeard) {
      const heard = this.highlights.playing ? this.highlights.focus() : this.followedCar();
      const eye = this.camera.matrixWorld.elements;
      this.audioFeed.frame(eyeDt, simRate, heard, eye[12]!, eye[13]!, eye[14]!);
      this.footsteps.frame(this.ragdolls.walkers, this.audio, eye);
      if (simRate > 0) this.barks.frame(this.showOpenWorld ? this.openWorld.city : null, this.audio);
      this.uiCues.frame(this.cuePhase(), this.cueTime(), this.cueWrecked(), this.onFoot.armed() ? this.onFoot.arms.weapon : null);
      const heardCars = this.highlights.playing ? this.highlights.cars() : this.live();
      this.audioEffects.moved[0] = this.highlights.playing || this.net.client ? -1 : this.pace.stepped;
      this.audioEffects.frame(eyeDt, simRate, heardCars, this.cine.marks.wheels, this.sparks, this.ragdolls);
      if (simRate > 0 && this.race.active && this.race.hydrants?.active && this.race.hydrants.spray.mesh.visible) this.audioEffects.hearWater(this.race.hydrants.spray.spouts);
      this.audio.frame(eyeDt, heardCars, heard, this.clock.timeScale * this.cine.timeWarp, this.playing && !held, this.ambientScene(eyeDt), this.cabinEye && !this.highlights.playing, this.cine.marks.describes(heardCars), simRate);
    } else {
      this.audioFeed.clear();
      this.audioEffects.clear(this.sparks, this.ragdolls);
      this.footsteps.clear();
    }
    lapPart(PART.audio);
    if (this.stage.night) this.stage.syncPools(this.poles);
    lapPart(PART.scenery);
    const drawAt = performance.now();
    this.fadeFrame(eyeDt);
    if (!this.skipDraw) {
      this.carFades.lend(this.live());
      this.partsOnCurb.lend(this.live(), this.showOpenWorld ? this.drawnFloor : null);
      this.scene.sync(this.warmsInFlight === 0);
      lapPart(PART.scenery);
      this.weatherArt.frame(eyeDt * simRate, eyeDt, this.cine.tier, this.canvas.height, this.cabinEye, this.watchedCar()?.group ?? null);
      PUDDLES.value = this.cine.tier === "ultra" && this.puddles ? 1 : 0;
      this.aimMirror();
      this.cine.render(this.scene, this.camera, eyeDt, this.markFocus());
      this.partsOnCurb.takeBack();
      this.carFades.takeBack(this.live());
      this.carsOnStreet.takeBack(this.live());
      this.frameDrawn();
      this.webgpu?.trail.frame(eyeDt, this.cine.tier);
    } else this.carsOnStreet.takeBack(this.live());
    this.renderMs = performance.now() - drawAt;
    this.tierWorkMs = takeTierWork();
    this.blend.restore();
    this.storeCleared();
    this.race.readFinish(); // after the restore: the blend draws skins between two steps, and the finish keeps the sim's
    this.hudAcc += eyeDt;
    if (this.hudAcc > (this.clock.timeScale < 0.5 ? 0.05 : 0.12)) {
      this.hudAcc = 0;
      lapPart(PART.rest);
      this.emitHud();
      lapPart(PART.hud);
    }
    this.workMs = performance.now() - t0;
  }

  /**
   * The wheel pass, after `blend.present`: a mark laid at the sim's own wheel stands up to a step ahead of the drawn tyre. It reads the cars the audio hears (a reel's in the
   * clip's order while it plays, nothing while it stands still), and what a reel's and a guest's cars moved over is the frame's `simDt`.
   */
  private wheelFrame(simDt: number, reelDt: number | null): void {
    lapPart(PART.rest);
    const replaying = this.highlights.playing;
    const cars = replaying ? this.highlights.cars() : this.live();
    if (reelDt !== null && reelDt <= MIN_SIM_DT) this.cine.marks.forget();
    const paced = reelDt === null && !this.net.client;
    this.cine.wheelFrame(simDt, cars, paced ? this.pace.drawn : simDt, this.net.client && !replaying, !paced || this.pace.steps > 0, this.fxDensity, this.isHeard);
    if (!replaying) this.cine.marks.walk(this.ragdolls.walkers, this.ragdolls.pickMesh);
    this.cine.marks.lie(this.ragdolls.pickMesh, this.ragdolls.walkers, cars);
    this.carSnow.frame(cars, simDt);
    lapPart(PART.fx);
    // A reel's cars keep the spatter they had: replays don't record it.
    if (!replaying) this.paintScratches.spatter(cars, this.cine.marks.wheels, simDt);
    lapPart(PART.paint);
  }

  /**
   * Deform LoD. Skinning (+ normals) is the per-vertex cost, so a car outside the view frustum
   * defers it and a small one skins every 2nd / 4th frame; the cage/shape solve always runs.
   * Deferred cars carry `skinOwed`, which `flushVisibleSkins` settles once the camera has moved,
   * so no car is ever drawn on-screen with a dent it has not been given. The followed car always skins.
   */
  private scheduleSkins(cars: DeformableCar[]): void {
    this.witness.aim(this.camera);
    this.aimCover(true);
    this.lodFrame++;
    const followed = this.followedCar();
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i]!;
      const px = car === followed ? Infinity : this.skinPixels(car);
      const stride = this.skinStride(px);
      this.lodStride[i] = stride;
      car.setNearView(stride === 1);
      const skinDeferred = stride === 0 || (this.lodFrame + i) % stride !== 0;
      const hidden = car !== followed && holdHidden(this.cover, this.race, car, stride, i, LOD_RADIUS);
      car.setHoldDeferred(hidden || (car !== followed && holdWaits(stride, skinDeferred)), hidden, stride === 0 ? 0 : holdDrift(LOD_RADIUS / px));
      car.deform.skinDeferred = skinDeferred;
    }
  }

  /**
   * After the camera update: any owed car now on screen at full rate, or just entering the view, skins before it draws.
   * Always reads the final camera into `witness`: next frame's FX spawns (decided before its rigs aim) ask that cone.
   */
  private flushVisibleSkins(): void {
    this.witness.aim(this.camera);
    this.aimCover(false);
    const cars = this.live();
    const followed = this.followedCar();
    const first = followed === null ? 0 : Math.max(0, cars.indexOf(followed));
    // A guest's owed skins take their turns as it draws the host's snapshots (`drawSnapshots`): flushed here, a pile-up's would all land in one frame.
    // Only a car the camera has just come to see (a cut, a look back) is drawn here: the followed one and the next few whole, the rest without their tyre hold.
    const turns = this.net.client && !this.highlights.playing;
    let whole = SKINS_A_FRAME;
    for (let k = 0; k < cars.length; k++) {
      const i = (first + k) % cars.length;
      const car = cars[i]!;
      const owed = car.deform.skinOwed;
      if (!owed && !car.holdOwed && !car.partsOwed) continue;
      const px = car === followed ? Infinity : this.skinPixels(car);
      const stride = this.skinStride(px);
      const hidden = car !== followed && holdHidden(this.cover, this.race, car, stride, i, LOD_RADIUS);
      const entered = car.unseen && !hidden;
      // A car the camera's move has just brought into view (off it as the frame was scheduled) is held now, however small: its last skin may be from long before.
      car.setHoldDeferred(hidden || (car !== followed && this.lodStride[i] !== 0 && holdWaits(stride, car.deform.skinDeferred)), hidden, stride === 0 ? 0 : holdDrift(LOD_RADIUS / px));
      if (owed && turns) {
        if (entered) {
          car.setNearView(stride === 1);
          car.enterNetView(whole-- > 0);
        }
      } else if (owed) {
        car.setNearView(stride === 1);
        if (stride === 1 || (stride > 1 && this.lodStride[i] === 0)) car.flushDeferredSkin();
        this.lodStride[i] = stride;
      }
      car.settleHold();
      car.settleParts();
    }
  }

  /** Reads the camera, as `witness.aim` just read it, into the cover; `newFrame` is the frame's first read. */
  private aimCover(newFrame: boolean): void {
    const e = this.camera.matrixWorld.elements;
    this.cover.aim(e[12]!, e[13]!, e[14]!, -e[8]!, -e[9]!, -e[10]!, newFrame);
  }

  /** Frames per skin of a car drawn `px` in radius (CSS px): 0 off screen, 1 when it is large. */
  private skinStride(px: number): number {
    return px === 0 ? 0 : px >= LOD_SMALL_PX ? 1 : px >= LOD_TINY_PX ? 2 : 4;
  }

  /** The projected radius (CSS px) of the car's sphere: 0 off-screen, Infinity with the camera inside it. Needs `witness.aim` this frame. */
  private skinPixels(car: DeformableCar): number {
    _lodCenter.set(car.group.position.x, car.group.position.y + 0.6, car.group.position.z);
    if (!this.witness.mayWitness(_lodCenter, LOD_RADIUS)) return 0;
    const d = _v.setFromMatrixPosition(this.camera.matrixWorld).distanceTo(_lodCenter);
    if (d <= LOD_RADIUS) return Infinity;
    const halfHeightPx = (this.renderer.domElement.height / this.renderer.getPixelRatio()) * 0.5;
    return (LOD_RADIUS / (d * detTan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)))) * halfHeightPx;
  }

  /** A guest's grid revs: its own car from its local pedal, the others from the host's race rows (`heardPedal`); off the grid idle, but for a car of the city's somebody is about to get away in (`CarPeople.revsUp`). */
  private easeGridRevs(dt: number): void {
    const own = this.net.ownCar;
    const cars = this.live();
    const p = this.race.phase;
    const grid = p === "grid" || p === "countdown";
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i]!;
      let pedal = 0;
      if (grid && car.driverOut === null) pedal = i !== own ? this.race.heardPedal(i) : this.seat.mode === "drive" && this.seat.carIndex === own ? this.seat.intent.gas : 0;
      else if (this.showOpenWorld && this.openWorld.people.revsUp(i, car, dt)) pedal = 1;
      car.gridRev = stepGridRev(car.gridRev, pedal, dt);
    }
  }

  private readonly pileSlomo = new PileSlomo();
  private slowedForPile = false;

  /** A pile Auto films in a race nobody drives, watched alone, slows time under the Slow-mo setting; time is back at its pace as soon as any of that ends. */
  private slowForPile(wallDt: number): void {
    const c = this.clock;
    const offered = this.race.active && !this.net.inRoom && this.autoSlomo && c.userTimeScale === null && this.seat.mode === "follow" && !this.view.flying;
    const slow = this.pileSlomo.step(offered && this.race.pileOnScreen, this.race.blowOnScreen, wallDt) && offered;
    if (slow) c.targetScale = PILE_SLOMO.scale;
    else if (this.slowedForPile) c.targetScale = c.userTimeScale ?? 1;
    this.slowedForPile = slow;
  }

  private maybePreSlowmo(wallDt: number): void {
    const c = this.clock;
    if (this.derbyMode || this.race.active || !this.autoSlomo || this.rigScene || !(c.phase === "approach" || (c.phase === "aftermath" && this.sceneId === "fleet"))) return;
    preImpact(c, this.contactEta(), this.elapsedSim, Math.max(PRE_IMPACT_LEAD, wallDt + FIXED), FIXED, this.throwSoon);
    if (c.phase === "approach" && c.targetScale < 1 && c.userTimeScale == null) this.fudgePredicted();
  }

  /** Whether the coming hit will throw a driver: his exit then plays at 1× (`THROW_ONSET`). */
  private readonly throwSoon = (): boolean => throwComing(this.live(), this.barrierUp ? this.barrier : null);

  // The world's hooks are these four functions for good, each with one call site per scene below: swapping a different closure into the
  // world's field (or one call site over several targets) per scene made every call site polymorphic, which SpiderMonkey bails out of.
  /** Each car-pair hit: the scene's own hook (the derby's credit, the race recorder, the Lab's), then the shake of whichever of the two is watched. */
  private readonly pairHit = (a: number, b: number, hit: ContactHit): void => {
    if (this.derbyMode) {
      this.derbyHit(a, b, hit);
      if (this.showLastTen) this.race.recorder.pairHit(a, b, hit);
    } else if (this.race.active) {
      this.race.pairHit(a, b, hit);
      if (this.showOpenWorld && this.crashCounts(a, b, hit)) this.cityCine.hit(a, b, hit);
    } else if (this.showLab) this.lab.pairHit(a, b, hit);
    else if (this.sceneId === "fleet") this.fleetHit(a, b, hit);
    this.noteHit(a, hit.impulse);
    this.noteHit(b, hit.impulse);
    if (this.isHeard) this.audioFeed.pair(this.cars[a]!, this.cars[b]!, hit);
  };

  /** The slab met a car: concrete against steel. */
  private readonly barrierHeard = (car: number, hit: ContactHit): void => {
    if (this.isHeard) this.audioFeed.wall(this.cars[car]!, hit.impulse, hit.contact.x, hit.contact.y, hit.contact.z, "concrete");
  };

  private readonly ambientNow: AmbientScene = { place: DEFAULT_PLACE, hour: 13, indoors: false, party: 0, rain: 0, sheltered: false };
  /** Footsteps from the walkers' gaits: read each frame with audio on. */
  private readonly footsteps = new FootstepFeed(SLOTS);
  private readonly barks = new BarkFeed();
  private uiCues!: UiCues;

  /** What the ambient bed is told each frame: where the player is, the hour, and whether he is under a roof (the wind comes from the camera's own motion, `GameAudio.frame`). */
  private ambientScene(wallDt: number): AmbientScene {
    const s = this.ambientNow;
    const followed = this.followedCar();
    s.indoors = false;
    s.party = this.showOpenWorld ? this.openWorld.partyMusic() : 0;
    s.song = this.showOpenWorld ? this.openWorld.worldSong(wallDt, this.desk.myCar()) : null;
    s.iceCream = this.showOpenWorld ? this.openWorld.iceCreamTruck() : null;
    s.air = null;
    s.mouths = null;
    if (this.showOpenWorld) this.hearVoices(s, wallDt);
    s.rain = this.weatherArt.rain;
    s.sheltered = this.weatherArt.sheltered;
    if (this.showOpenWorld) {
      s.place = "openworld";
      s.hour = hourOfDay(this.openWorld.gameMinute());
    } else if (this.race.active) {
      s.place = coursePlace(this.race.courseId);
      s.hour = hourOfDay(null, this.race.timeOfDay);
      s.indoors = followed !== null && this.race.inTunnel(this.seat.carIndex);
    } else {
      s.place = this.derbyMode ? "arena" : DEFAULT_PLACE;
      s.hour = hourOfDay(null);
      s.indoors = this.showGarage || this.showShowcase || this.showLab;
    }
    return s;
  }

  /** The race phase the UI cues follow: a race's, or a derby's read from its clock (null: neither is running). */
  private cuePhase(): RacePhase | null {
    if (this.race.active) return this.race.phase;
    if (!this.derbyMode || !this.derby.active) return null;
    if (this.derby.winnerId !== null) return "finished";
    return this.derby.time < -COUNTDOWN ? "grid" : this.derby.time < 0 ? "countdown" : "racing";
  }

  private cueTime(): number {
    return this.race.active ? this.race.time : this.derby.time;
  }

  /** The followed car, driven by the player, is wrecked. */
  private cueWrecked(): boolean {
    return this.seat.mode === "drive" && (this.followedCar()?.crashed ?? false);
  }

  /** Before each slice: a rig scene's or the Lab's own step; true when it stepped the slice itself. */
  private readonly beforeSlice = (h: number): boolean => {
    if (this.rigScene && !this.showStack) return this.rigSlice(h);
    if (this.showLab) return this.lab.slice(h);
    return false;
  };

  /** A door, mirror or top met between two cars: the race recorder keeps both (`World.partTouch`). */
  private readonly partTouch = (a: number, b: number): void => {
    if (this.isRecorded) this.race.partTouch(a, b);
  };

  /** A loose part met another car's top: the race recorder keeps that car with the part's (`World.partMet`). */
  private readonly partMet = (own: number, top: number): void => {
    if (this.isRecorded) this.race.partMet(own, top);
  };

  /** Each car at a slice's end. The corkscrew's walls hold its car on its floor: the ramps are put away there (`SCENE_PROPS`), like the slab and the balls, so their faces cannot stand in for them (a 6 m/s car slid off the bank onto its roof) or wall in a parked car. */
  private readonly collide = (car: DeformableCar, i: number, h: number): void => {
    if (this.race.active) this.raceCollide(car, i, h);
    else if (this.derbyMode) this.derbyCollide(car, i, h);
    else if (this.showCorkscrew) this.corkCollide(car);
    else if (this.showLab) this.lab.collide(car, i, h);
    else if (this.minigameMode !== null) {
      this.rigCollide(car, i, h);
      this.minigames.collide(car, i);
    } else this.rigCollide(car, i, h);
  };

  /** A driver thrown out: his dummy flies (`release`: a minigame's boost), the minigame knows he is out, the race recorder and the netplay peers hear of it. */
  private throwDriver(e: Ejection, cars: readonly DeformableCar[], release?: ReleaseScale): void {
    if (e.car !== this.awayCar() && !this.onFoot.takeEjected(e)) this.ragdolls.launch(e, cars, true, release);
    this.desk.driverEjected(e.car);
    this.cityCine.threw(e.car);
    if (this.showOpenWorld) this.openWorld.driverThrown(e.car, e.pos);
    if (this.minigameMode !== null) this.minigames.noteThrown();
    if (this.isRecorded) this.race.recorder.eject(e);
    this.net.sendEject(e);
  }

  /** The hook is on offer: weapon 0 in hand, on foot in the open world, on any machine (a guest sends its fire as an act). */
  private tetherOffered(): boolean {
    return this.onFoot.afootInOpenWorld && this.onFoot.arms.weapon === "hook";
  }

  /** The on-foot control is offered: the game is running a scene with a player's car to leave (not the garage, the lab or the showcase), and no reel, fade, boot warm-up or race menu holds it. Online or off. */
  private onFootOffered(): boolean {
    if (this.highlights.playing || !this.playing || this.warming || this.sceneFade.pending !== null) return false;
    return !this.showGarage && !this.showLab && !this.showShowcase && !this.race.menuOpen;
  }

  /** The race's recorder hears of this scene: a race, free roam, or the derby while the capture tool is on. */
  private get isRecorded(): boolean {
    return this.race.active || (this.derbyMode && this.showLastTen);
  }

  /** The derby as a race's recorder keeps it, nobody in it a racer: it makes no highlights. */
  private recordDerby(cars: readonly DeformableCar[]): void {
    const { recorder } = this.race;
    if (!recorder.goesOn(DERBY_CLIP)) recorder.begin(DERBY_CLIP, HANDLING.realism, this.clock.wallSinceImpact > 0.2, 0, (i) => (i === this.ownCar() ? "You" : `Car ${i}`), this.derbyRound);
    recorder.startStep(cars);
  }

  private fixedStep(dt: number): void {
    const cars = this.live();
    const rolls = this.derbyMode && this.showLastTen;
    if (rolls) this.recordDerby(cars);
    // Race: every car (the player too) is driven through its controller slot by the director.
    if (this.race.active) this.race.drive(dt);
    const driven = this.seat.mode === "drive" && !this.race.active ? this.seat.carIndex : -1;
    if (driven >= 0 && driven < cars.length) {
      const car = cars[driven]!;
      const seatHeld = this.derbyMode && (this.derby.held(driven) || car.driverOut !== null);
      if (car.deform.drivetrainAlive && !seatHeld) applyDrive(car, this.seat.input(car, dt), dt);
      if (this.seat.selfRight(car.group.matrixWorld.elements[5]!, car.velocity.length(), dt)) this.recoverDriven();
    }
    // The player on foot has left his car with its brakes on (the race director holds it in a race; the other scenes here).
    const left = this.awayCar();
    const away = !this.race.active && left >= 0 && left < cars.length && cars[left]?.deform.drivetrainAlive ? left : -1;
    if (away >= 0) applyDrive(cars[away]!, this.standHold, dt);
    this.net.drive(cars, dt, driven);
    if (this.derbyMode && this.derby.winnerId == null) {
      const snaps = this.derby.snapshots(cars.length);
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i]!;
        snapshotAiCar(snaps[i]!, i, c, carRuns(c));
      }
      for (let i = 0; i < cars.length; i++) {
        const car = cars[i]!;
        // A thrown-out driver is nobody's input, the player's and a peer's car too: it coasts, a wreck to the rules (`carRuns`).
        if (car.driverOut !== null) applyDrive(car, COAST, dt);
        else if (i !== driven && i !== away && !this.derbySeated.has(i)) {
          applyAiDrive(car, this.derby.think(snaps[i]!, snaps, dt), dt);
          if (this.derby.recoverDue(i, car, dt)) this.recoverCar(car);
        }
      }
    }
    // A crashed car nobody drives still rolls on its drive's law (car-air `driven` skips tyre friction for it): the race, the derby
    // before its winner and the net host drive theirs; the rest take the idle pedals here.
    if (!this.race.active && !(this.derbyMode && this.derby.winnerId == null)) {
      for (let i = 0; i < cars.length; i++) {
        const car = cars[i]!;
        if (i === driven || i === away || car.parked || !car.crashed || !car.deform.massActive || this.net.drives(i, driven)) continue;
        applyDrive(car, this.wreckCoast, dt);
      }
    }
    const w = this.world;
    w.cars = cars;
    w.barrier = this.barrierUp ? this.barrier : null;
    w.barrierHits = this.barrierHits;
    w.beforeSlice = this.beforeSlice;
    w.pairHit = this.pairHit;
    w.partTouch = this.partTouch;
    w.partMet = this.partMet;
    w.collide = this.collide;
    w.barrierHit = this.barrierHeard;
    w.lone = this.race.active;
    w.restSleep = this.showOpenWorld;
    if (!this.race.active && !this.showLab) this.syncRigs();
    this.ejection.ctx = this.derbyMode ? "derby" : "default";
    this.ejection.minigame = this.minigameMode !== null;
    w.fine = this.pace.fine;
    lap(w.phases, PHASE.drive);
    if (w.tethers.sim && this.isRecorded) this.race.recorder.tethered();
    stepWorld(w, dt);
    // The slab names no car: a hit it took from the watched one, at the step's hardest contact next to that car.
    const watched = this.seat.mode !== "global" ? cars[this.seat.carIndex] : undefined;
    const at = w.strongest.contact;
    if (watched && at && this.barrierUp && this.barrierHits[this.seat.carIndex]) {
      const dx = at.x - watched.group.position.x;
      const dz = at.z - watched.group.position.z;
      if (dx * dx + dz * dz < 16) this.noteHit(this.seat.carIndex, w.strongest.impulse);
    }
    // A driver thrown out this step (`EjectionWatch`): his dummy flies, the race recorder and the netplay peers hear of it.
    const ejected = this.ejection.take();
    for (let k = 0; k < ejected.length; k++) {
      const e = ejected[k]!;
      if (this.minigameMode === MINIGAME_MODE.longJump) this.minigames.holdForBail(e, this.elapsedWall);
      else this.throwDriver(e, cars, this.minigameMode === null ? undefined : THROW_BOOST[this.minigameMode]);
    }
    const bailed = this.minigameMode === MINIGAME_MODE.longJump ? this.minigames.bailThrowDue(this.elapsedWall) : null;
    if (bailed !== null) this.throwDriver(bailed.event, cars, bailed.release);
    if (this.race.active) this.race.step(dt, w.shape, w.loners);
    if (rolls) this.race.recorder.endStep(cars, dt, w.shape, w.loners);

    const { impulse, contact, normal } = w.strongest;
    // The Lab's crash is its throw's first contact (`Lab.shot`): a stack settling before any throw is no crash.
    const shot = this.showLab ? this.lab.shot : null;
    if (shot && shot.contactS !== null && this.clock.phase === "approach") {
      this.beginCinematic(shot.contactAt, shot.normal, shot.speedBefore);
    } else if (!this.derbyMode && !this.race.active && !this.showStack && !this.showLab && !struck(this.clock) && contact && normal && impulse > 0.4) {
      this.beginCinematic(contact, normal, impulse, undefined, w.strongest.wall ? WALL_HIT : CAR_HIT);
    } else if ((this.derbyMode || this.race.active) && contact && normal && impulse > SPARK_MIN_IMPULSE && this.elapsedWall - this.sparkAt > 0.16) {
      const sees = this.witness.sees(contact, FX_REACH.sparks);
      if (sees) this.sparkAt = this.elapsedWall;
      this.sparkShower(contact, normal, impulse, sees);
    }
    this.openWorld.step(dt);
    lap(w.phases, PHASE.rules);
  }

  private emitContactFx(): void {
    if (this.clock.phase === "approach" || this.fxPoofed) return;
    const cars = this.live();
    let contact: THREE.Vector3 | null = null;
    let normal: THREE.Vector3 | null = null;
    if (firstMassContact(cars, _p, _n)) {
      contact = _p;
      normal = _n;
    }
    if (!contact && this.barrierUp) {
      const hi = this.barrierHits.findIndex(Boolean);
      const hitCar = hi >= 0 ? cars[hi] : null;
      if (hitCar) {
        _bp.copy(hitCar.deform.massWorld("bumperFL")).add(hitCar.deform.massWorld("bumperFR")).multiplyScalar(0.5);
        _bp.y = 0.32;
        _bn.set(detCos(this.barrier.yaw), 0, -detSin(this.barrier.yaw));
        contact = _bp;
        normal = _bn;
      }
    }
    if (!contact) return;
    const src = this.nearestCar(contact);
    this.armEngineSmoke(src);
    if (!this.fxPoofed) {
      this.sparks.poof(contact, normal!, Math.max(24, (48 * this.fxDensity) | 0), 48);
      this.smoke.plume(contact, src.velocity, Math.max(10, (16 * this.fxDensity) | 0));
      this.fxPoofed = true;
    }
  }

  private updatePhase(wallDt: number): void {
    if (this.derbyMode || this.race.active) return;
    const settled = this.clock.phase === "aftermath";
    stepPhase(this.clock, wallDt);
    // A minigame has no loop and no timer: the dummy lies where he lands, and the session waits for the player's Retry.
    if (this.minigameMode !== null) {
      this.minigames.step(this.ragdolls, this.seat.mode === "drive" && this.seat.carIndex === 0, this.carA, wallDt);
      return;
    }
    // A thrown range driver holds the loop until his landing has been shown (`RangeRun`); otherwise it runs as the
    // fleet's, after any ride-along with thrown drivers. The Lab never loops: the wreckage stays until the player resets.
    const still = this.showRange ? this.ragdolls.latest(_v) : -1;
    const shown = this.showRange && this.rangeRun.step(still >= 0, this.ragdolls.latestSettled, _v.x, wallDt);
    if (this.looping && !this.onFoot.active && !this.showLab && !this.showGarage && !this.showShowcase && (shown || (still < 0 && settled && !this.ragdolls.rideAlong && !this.showPistons && this.clock.wallSinceImpact > (this.showCompactor ? 14 : 10.4)))) this.randomizeAndReset();
  }

  /** `aimRigs`'s derby centroid set, refilled per frame. */
  private readonly aliveBuf: DeformableCar[] = [];
  private readonly freeInput = blankFreeInput();

  /**
   * What the spectator cams read from the scene: the solids and the rival racers when they pick a shot, the course's own
   * solids per frame (the chase push-out); `cut` is the Auto cam's cut, where the Auto driver may hand over another car.
   */
  private readonly specScene: SpecScene = {
    sight: () => this.sceneSight(this.followedCar(), true),
    rivals: () => (this.race.active ? this.live().slice(0, this.race.racers.length) : this.live()),
    fixed: () => this.chaseSight(true),
    cut: (car) => {
      if (this.race.auto) this.race.autoStep(this.view.auto.cuts, true);
      return this.followedCar() ?? car;
    },
  };

  /** The car the shot watches: the reel's focus car while a clip plays (null in its flights), else the seat's. */
  private watchedCar(): DeformableCar | null {
    return this.highlights.playing ? this.highlights.focus() : this.followedCar();
  }

  /** What the shot watches, for the tyre-mark window: the crash cam's hit while it cuts, else the watched car, else the eye. */
  private markFocus(): THREE.Vector3 {
    if (this.cine.cutting) return this.cine.crash.hit;
    // Auto films a car from low down and far off: the ground its view meets is far short of it.
    if (!this.highlights.playing && this.autoCamOn && this.openWorld.autoCar >= 0) return this.cars[this.openWorld.autoCar]!.group.position;
    // The free view, the Auto camera, the city's crash cinematic and a player on foot are out in the street, wherever the car stands.
    if (!this.highlights.playing && (this.view.flying || this.autoCamOn || this.cityCine.on || this.onFoot.active)) return this.cine.groundSeen(this.camera);
    const car = this.watchedCar();
    return car ? car.group.position : this.camera.position;
  }

  /** What the sun's shadow box stands round on a course: the crash cam's hit, the subject of the Auto camera, the player on foot or the watched car; for a free eye, and where none of them is filmed, the ground it looks at. */
  private shadeFocus(): THREE.Vector3 {
    if (this.cine.cutting) return this.cine.crash.hit;
    if (!this.highlights.playing && !this.view.flying && !this.cityCine.on) {
      if (this.autoCamOn) return this.view.look;
      if (this.onFoot.active && this.ragdolls.walkerTorso(_p)) return _p;
      const car = this.followedCar();
      if (car) return car.group.position;
    }
    return this.cine.groundSeen(this.camera, SHADE_AHEAD * this.sun.shadow.camera.right);
  }

  /** The cars' wheels on the street as drawn, and the eye on the followed car's hood with them. */
  private standCars(dt: number): void {
    const cars = this.live();
    const { carsOnStreet, view } = this;
    carsOnStreet.frame(cars, this.showOpenWorld ? this.drawnFloor : null, dt);
    const followed = this.followedCar();
    view.drive.drawnUp = view.drive.drawnNoseUp = 0;
    if (!followed) return;
    const i = cars.indexOf(followed);
    if (i < 0) return;
    carsOnStreet.stand(i, followed);
    view.drive.drawnUp = carsOnStreet.up;
    view.drive.drawnNoseUp = carsOnStreet.noseUp;
  }

  /** The rigs' shot, then the rear-view hold over it (undone before the next frame's rigs, so they never see it). */
  private updateCamera(wallDt: number): void {
    this.view.unflip();
    // The ride's end hands the camera to the rigs below it: they work on the pose they left (`unfadeRide`), and the
    // camera shown eases out of the ride's last pose into theirs, never a jump (a reel's shots are its own).
    this.ragdolls.unfadeRide(this.camera);
    this.aimRigs(wallDt);
    this.ragdolls.fadeRide(this.camera, wallDt, !this.highlights.playing);
    if (this.highlights.playing || this.cityCine.on) return;
    const back = this.view.rear && !this.view.flying && !this.onFoot.active ? this.followedCar() : null;
    if (back?.group.visible) this.view.lookBack(back, this.chaseSight(true), wallDt);
  }

  /** The free view's frame: the held keys and sticks (none under a menu), over the scene's footprint. */
  private flyFree(wallDt: number): void {
    sceneExtent(this.view.free.extent, this.derbyMode, this.race.active ? this.race.courseBounds() : this.showRange ? this.minigames.bounds() : this.showShowcase ? showcaseBounds() : null);
    this.view.frameFree(readFreeInput(this.keys, this.pad.state, this.race.menuOpen, this.freeInput), wallDt);
    if (this.showShowcase) this.followShowcaseEye(this.view.free, wallDt);
  }

  private aimRigs(wallDt: number): void {
    this.cabinEye = false;
    // Driving is not spectating: the free view ends where a seat takes the wheel.
    if (this.seat.mode === "drive") this.view.leaveFree();
    this.cine.crash.cars = this.live();
    if (this.highlights.playing) {
      // The reel frames its own shots: the crash cam over the hit while its window is open, then the subject's thrown driver's ride-along.
      this.reelFov ??= this.camera.fov;
      this.highlights.aim(this.camera, wallDt, this.cine);
      // The free view flies over the reel: its cuts still run underneath, and the eye is the viewer's.
      if (this.view.flying) this.flyFree(wallDt);
      return;
    }
    if (this.cityCine.aim()) return;
    // The crash cam plays its cuts first (letterbox, bars and clock too); a thrown driver's ride-along, which opens on his
    // exit's windshield and then frames the dummy, waits for its window to close (the range's own dummy cam rides at once).
    // A drag hands the ride to the orbit around the dummy, the ride's cuts waiting; the ride then picks up from the user's view.
    // Until he walks on or gets in or out of a car, his walker stands there while he watches others.
    const { phase } = this.onFoot.flow;
    if (!(this.watchesOthers && phase !== "entering" && phase !== "exiting" && !this.onFoot.steer.wantsToWalk()) && this.onFoot.aim(wallDt)) {
      // The walker's camera is the player's alone: a ride-along's or the Auto camera's hold on the view ends, or a press of the mouse would take the orbit's pose from the eye and its aim and put it in first person.
      this.view.frameRide(null);
      this.openWorld.setAuto(false);
      return;
    }
    // The chase sight is built only where Auto frames: driving, `frameDrive` builds the frame's one.
    if (this.showOpenWorld && this.openWorld.autoOn && this.openWorld.aimAuto(this.camera, this.chaseSight(true), wallDt, (this.autoOrbitOfView ??= autoOrbitOf(this.view)))) {
      this.view.setLens(null, false);
      this.view.pos.copy(this.camera.position);
      return;
    }
    // The Range's ride takes the camera while the crash cam cuts (it does not wait for it): the ride's lens is the shot's, not the cut's.
    const cut = !this.cityCine.on && this.cine.direct(this.camera, wallDt, !this.view.flying && !this.view.userFramed && this.seat.mode !== "drive", null, !(this.showRange && this.ragdolls.rideAlong));
    if (this.view.flying) {
      // The free eye ignores the target, but the Auto director must still move the named car when it finishes (no cuts: the camera makes none).
      if (this.race.auto) this.race.autoStep(-1, true);
      this.flyFree(wallDt);
      return;
    }
    const watched = this.followedCar() ? this.seat.carIndex : -1;
    const held = this.view.rideHeld(this.ragdolls.rideAlong, wallDt);
    const waits = this.cine.holding && !this.showRange;
    const ride = waits ? "none" : this.ragdolls.frameCamera(this.camera, wallDt, this.showRange, watched, held, this.view.lens, this.specScene.sight, this.minigameMode === null ? 0 : MINIGAME_AIM_LEAD, this.race.active ? this.rideSolids : null);
    this.view.frameRide(ride === "none" ? null : this.ragdolls.rideLook);
    if (ride === "held") this.view.orbit(wallDt, 0, false);
    if (ride !== "none" || cut) return;
    // The Auto driver (race spectating): a camera that makes no cuts is itself the cut; the Auto cam cuts in `specScene.cut`.
    if (this.race.auto) this.race.autoStep(this.view.specView(this.race.chase) === "auto" ? this.view.auto.cuts : -1, this.view.specView(this.race.chase) !== "auto");
    const followed = this.followedCar();
    // Off the disc's rim (from the first centimetre of drop): the eye settles on the rim at shoulder height and keeps
    // the falling car centred, then holds once it vaporizes.
    const fp = followed?.group.position;
    if (followed && fp && (followed.falling || followed.vaporized || (fp.y < -0.01 && activeGround().heightAt(fp.x, fp.z, fp.y) === NO_FLOOR))) {
      this.view.watchFall(followed, wallDt, followed.vaporized);
      return;
    }
    if (followed && followed.group.visible && this.seat.mode === "drive") {
      // The body's ride reaches the chase and hood cams on every FX tier but "off" (0.0004 ms a frame), unless motion is reduced.
      this.view.drive.ride = this.cine.tier !== "off" && !this.clock.reduceMotion;
      this.view.frameDrive(followed, this.specScene.fixed(), wallDt, this.playing);
      this.cabinEye = this.seat.view === "first";
      return;
    }
    // Following (spectating): the chosen spectator cam, on the rigs too (their default is the orbit, which falls through).
    if (this.seat.mode === "global" && !this.view.flying) this.view.spec = null;
    const spec = this.view.specView(this.followsInChaseView);
    if (followed && followed.group.visible && this.view.frameSpectate(followed, spec, this.specScene, wallDt, this.playing)) return;
    // The garage's orbit keeps the centre `frameGarage` gave it (the car's shot or the driver's chest): no case below sets it.
    const look = this.view.look;
    if (followed && followed.group.visible) {
      // Over the car's own height: a race course climbs hills and bridges.
      look.set(followed.group.position.x, followed.group.position.y + 0.7, followed.group.position.z);
    } else if (this.rigScene) {
      look.set(this.carA.group.position.x, this.showStack ? this.stackLookY(wallDt) : 0.55, this.carA.group.position.z);
    } else if (this.derbyMode && this.derby.winnerId != null) {
      const champ = this.cars[this.derby.winnerId];
      if (champ) this.lookOver(champ.group.position.x, champ.group.position.z);
    } else if (this.derbyMode) {
      const alive = this.aliveBuf;
      const live = this.live();
      let n = 0;
      for (let i = 0; i < live.length; i++) if (live[i]!.deform.drivetrainAlive) alive[n++] = live[i]!;
      alive.length = n;
      centroid(_v, n ? alive : live);
      this.lookOver(_v.x, _v.z);
    } else if (this.showLab) {
      // A phone turned on its side (or back) gets that shape's shot: its lens and distance are fitted to the screen's width, so a
      // view the player turned on the other shape means nothing on this one.
      if (this.camera.aspect < 1 !== this.labUpright) this.frameLab();
      look.copy(this.labLook);
    } else if (!this.showGarage) {
      centroid(_v, this.live());
      this.lookOver(_v.x, _v.z);
    }

    // The Lab holds still for the aim, and the garage for the paint and the picks: a turning view would turn every flick or stroke.
    let spinRate = 0;
    if (this.autoRotate && this.playing && this.seat.mode !== "drive" && !this.showLab && !this.showGarage) {
      spinRate = this.showPistons ? PISTON_ORBIT_RATE : this.clock.phase === "approach" ? 0.12 : 0.32;
    }
    this.view.orbit(wallDt, spinRate, this.playing, this.rigScene || this.showLab || this.showGarage ? null : this.chaseSight(followed !== null && followed.group.visible));
  }

  /** Aim the orbit 0.7 m over the surface at (x, z): the cars' mean spot can lie over a derby mound or ramp, and the eye's clear line starts at the aim. */
  private lookOver(x: number, z: number): void {
    const g = activeGround().heightAt(x, z);
    this.view.look.set(x, (g === NO_FLOOR ? 0 : g) + 0.7, z);
  }
}
