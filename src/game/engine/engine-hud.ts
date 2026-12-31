import { stackLoads } from "../scenes/stack-rig.ts";
import { LAB_PRESET } from "../scenes/constants.ts";
import type { GarageHud, HudStore, LabHud } from "../hud/hud-store.ts";
import { carGauge, gaugeDrift, gaugeMeter } from "../match/car-view.ts";
import { HANDLING } from "../vehicle/vehicle-classes.ts";
import { mayRecoverFlipped, NO_DRIFT } from "../vehicle/car-drive.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { EngineWarm } from "./engine-warm.ts";
import type { RaceHud } from "../match/types.ts";
import { WALL } from "./engine-lab.ts";
import { knobValues } from "../hud/knobs.ts";
import { StateLog } from "../hud/state-log.ts";
import { lookColours } from "../present/car-look.ts";
import { ownLook } from "../present/driver-look.ts";
import { KPH_PER_MS } from "../kernel/constants.ts";
import { SCENE_TIME_MAX, WATCHES_ABOVE } from "./fast-time.ts";
import type { Garage } from "./garage.ts";

/** The race HUD while the open world's Auto camera is up: the camera is on no car of the viewer's, so there is no drive gauge to read. */
const NO_DRIVE_VIEW: Pick<RaceHud, "view"> = { view: null };

/**
 * HUD publish: the engine's state as one `CrashHudState` snapshot.
 */
export abstract class EngineHud extends EngineWarm {
  private timeNote(): string | null {
    const { timeSetting, speed } = this;
    if (timeSetting === null) return null;
    if (this.net.inRoom) return "Online: always 1x";
    if (speed > WATCHES_ABOVE) return `Watching at ${this.fast.reached.toFixed(1)}x of ${speed}x. Touch the controls for normal speed`;
    if (speed > 1) return `${this.fast.reached.toFixed(1)}x of ${speed}x`;
    return timeSetting > SCENE_TIME_MAX ? `${SCENE_TIME_MAX}x here. Faster in the open world, alone` : null;
  }
  /** The UI's store (CrashLab's, passed to the constructor): one per engine. */
  protected hudStore!: HudStore;
  /** What a quick report tells of the last minute and a half. */
  protected readonly stateLog = new StateLog();

  /**
   * Car `i`'s boost meter as its driver keeps it (0-1), the one rule the HUD and the host's snapshots read: this browser's seat; in a race
   * the race's rule (`RaceDirector.meterOf`); in a derby the derby AI where this browser runs it (not a peer's seated car, not on a client);
   * else what netplay heard. Null for a car with no nitrous: police, traffic, a car nobody drives.
   */
  meterOf(i: number): number | null {
    if (this.race.active) return this.race.meterOf(i);
    if (this.seat.mode === "drive" && this.seat.carIndex === i) return this.seat.boost;
    if (this.derbyMode && !this.net.client && !this.derbySeated.has(i)) return this.derby.brain.meter[i]!;
    return this.net.heard(i);
  }

  protected emitHud(): void {
    const cars = this.live();
    const { heads, mind, society, people } = this.thoughtsHud();
    const relVel = this.fleetClosing();
    const eta =
      this.clock.phase === "approach" && !this.rigScene ? this.contactEta() : 0;
    // The sandbox's readouts (the lead car's speed, the closing speed, the clock) are drawn only where there is no race: a race's HUD has its own, and these would change every publish for nothing.
    const sandbox = !this.race.active;
    const carMass = this.carA.deform.totalMass;
    const pistonEnergy = this.pistons.shotEnergy(carMass);
    // The viewed car outside a race (a race publishes its own view), driven or watched: the gauge its driver has (`meterOf`).
    // Only a car this browser drives can be reset from here.
    const id = this.race.active || this.seat.mode === "global" ? -1 : this.seat.carIndex;
    const viewed = id >= 0 ? cars[id] : undefined;
    const drives = this.seat.mode === "drive";
    // The slide the seat keeps, copied (the seat goes on writing it); only a car this browser drives has one.
    const seatDrift = drives ? gaugeDrift(this.seat.drift) : NO_DRIFT;
    const drivenView = viewed && {
      id,
      racer: null,
      ...carGauge(viewed),
      brakeCue: 0,
      boost: gaugeMeter(this.meterOf(id)),
      drift: seatDrift,
      chase: null,
      canReset: drives && this.mayRecover(viewed),
    };
    const speech = this.speechState();
    this.hudStore.publish({
      playing: this.playing,
      looping: this.looping,
      showRig: this.showRig,
      showParticles: this.showParticles,
      showTrackDebug: this.showTrackDebug,
      showLastTen: this.showLastTen,
      lastTenPresses: this.lastTenPresses,
      showThoughts: this.showThoughts,
      showSociety: this.showSociety,
      peopleStat: this.peopleStat,
      heads,
      mind,
      society,
      people,
      showBarrier: this.barrierUp,
      showBalls: this.ballsUp,
      showRamps: this.rampsUp,
      showCompactor: this.showCompactor,
      showPistons: this.showPistons,
      pistons: {
        selected: this.pistonSelected,
        speedKph: this.pistons.config.speedKph,
        massKg: this.pistons.config.massKg,
        hardness: this.pistons.config.hardness,
        holdCar: this.pistons.config.holdCar,
        hopSeconds: this.pistons.config.hopSeconds,
        hopSynced: this.pistonHopSynced(),
        busy: this.pistons.busy,
        energyKj: pistonEnergy / 1000,
        ebsKph: Math.sqrt((2 * pistonEnergy) / carMass) * 3.6,
      },
      showDoors: this.showDoors,
      showCorkscrew: this.showCorkscrew,
      stack: this.showStack ? { ...this.stack.config, dropped: this.stack.dropped, ...stackLoads(cars, this.stack.dropped) } : null,
      lab: this.showLab ? { preset: this.lab.preset ?? LAB_PRESET.cards, shot: this.labShotHud() } : null,
      garage: this.showGarage && this.garage ? this.garageHud(this.garage) : null,
      showcase: this.showShowcase,
      openworld: this.showOpenWorld,
      pendingScene: this.sceneFade.pending,
      inRoom: this.net.inRoom,
      isGuest: this.net.client,
      doors: {
        side: this.doorRig.side,
        kph: this.doorRig.kph,
        kg: this.doorRig.kg,
        open: this.carA.doorHinge(this.doorRig.side).theta > 0.01,
        busy: this.doorRig.phase === "run",
        energyJ: 0.5 * this.doorRig.kg * (this.doorRig.kph / KPH_PER_MS) ** 2,
        shot: this.doorShot && {
          detached: this.doorShot.detached,
          doorDeg: this.doorShot.doorDeg,
          latched: this.doorShot.latched,
          panelHinge: this.doorShot.panelHinge,
          bodyMm: Math.max(this.doorShot.bodyParticleMm, this.doorShot.bodyVertexMm),
        },
      },
      range: this.showRange && this.minigameMode === null ? { distance: this.rangeRun.distance, landed: this.rangeRun.landed } : null,
      minigame: this.minigameMode === null ? null : this.minigames.hud(),
      autoRotate: this.autoRotate,
      autoSlomo: this.autoSlomo,
      audioOn: this.audioOn,
      fxTier: this.cine.tier,
      fxAuto: this.autoFx.auto,
      fxLoading: this.fxLoading,
      drawDistance: this.quality.draw,
      renderScale: this.quality.scale,
      shadowQuality: this.quality.shadow,
      viewFar: Math.round(this.camera.far),
      pixelRatio: this.quality.pixelRatio,
      shadowMap: this.sun.shadow.mapSize.x,
      celLook: this.celLook,
      proceduralSky: this.proceduralSky,
      halftone: this.halftone,
      hatching: this.hatching,
      rimLight: this.rimLight,
      minds: this.minds,
      speech: this.speech,
      speechPhase: speech.phase,
      speechMegabytes: speech.megabytes,
      materialStrength: this.materialStrength,
      contourStrength: this.contourStrength,
      candyStrength: this.candyStrength,
      night: this.stage.night,
      wet: this.stage.wet,
      weather: this.weatherShown(),
      sky: this.stage.skyMode,
      deformMode: this.deformMode,
      phase: this.clock.phase,
      timeScale: this.clock.timeScale,
      userTimeScale: this.timeSetting,
      timeNote: this.timeNote(),
      elapsed: sandbox ? this.elapsedWall : 0,
      speedA: !sandbox || this.showCompactor ? 0 : (cars[0]?.velocity.length() ?? 0),
      speedB: !sandbox || this.showCompactor ? 0 : (cars[1]?.velocity.length() ?? 0),
      closingKph: sandbox ? relVel * 3.6 : 0,
      impactKph: this.impactKph,
      eta: sandbox && Number.isFinite(eta) ? eta : 0,
      cageCount: this.carA.deform.cageCount,
      sensorCount: this.carA.deform.sensorCount,
      squash: this.squash,
      buckle: this.buckle,
      fxDensity: this.fxDensity,
      musicVolume: this.musicVolume,
      engineVolume: this.engineVolume,
      tyreVolume: this.tyreVolume,
      crashVolume: this.crashVolume,
      glassVolume: this.glassVolume,
      worldVolume: this.worldVolume,
      uiVolume: this.uiVolume,
      trackSerial: this.audio.trackSerial,
      nowPlaying: this.audio.nowPlaying,
      carCount: this.carCount,
      watchTargets: this.race.active ? this.race.watchTargets() : this.carCount,
      speedMin: this.speedMin,
      speedMax: this.speedMax,
      traceSamples: this.captureTrace ? this.trace.samples.length : this.trace.setupCopied ? 1 : 0,
      wallGap: this.showCompactor ? this.compactor.face * 2 : 0,
      compactStage: this.showCompactor ? this.compactor.stage : "open",
      fps: this.fps,
      captureTrace: this.captureTrace,
      derby: this.derbyMode,
      derbyWinner: this.derby.winnerName,
      derbyDecided: this.derby.decided,
      derbyTime: this.derby.active ? this.derby.time : null,
      derbyView: this.derbyMode ? (drivenView ?? null) : null,
      fleetView: this.derbyMode ? null : (drivenView ?? null),
      derbyBoard: this.derby.board.map((r) => ({
        id: r.id,
        name: r.name,
        score: r.score,
        alive: r.alive,
        out: r.out,
        clock: r.clock,
        watched: this.seat.mode !== "global" && this.seat.carIndex === r.id,
      })),
      race: this.race.active ? { ...this.race.hud(), weather: this.weatherShown(), ...this.reelHud(), ...(this.autoCamOn ? NO_DRIVE_VIEW : {}) } : null,
      seat: this.seat.mode,
      foot: this.onFoot?.hud() ?? null,
      lookAt: this.lookAtText(),
      bust: this.bustText(),
      gameMinute: this.gameMinuteText(),
      city: this.cityHud(),
      ...this.cityLook,
      onAir: this.onAirText(),
      watching: this.autoCamOn,
      tether: this.tether?.hud() ?? null,
      radio: this.carRadio?.state() ?? null,
      boost: this.seat.boost,
      drift: seatDrift,
      view: this.seat.view,
      cam: this.seat.mode === "follow" ? this.view.specView(this.followsInChaseView) : this.view.flying ? "free" : this.autoCamOn ? "auto" : null,
      pad: this.pad.label,
      padFamily: this.pad.family,
      padMapped: this.pad.mapped,
      realism: HANDLING.realism,
      rumble: this.rumble,
      boostZoom: this.boostZoom,
      showTurns: this.showTurns,
      reflections: this.reflections,
      puddles: this.puddles,
      renderer: this.rendererPick,
      webgpuRefused: this.webgpuRefused,
      playerCar: this.playerCar.id,
      mouseLook: this.view.locked,
      ...knobValues(),
    });
    this.stateLog.note(performance.now() / 1000, this.camera.position, this.hudStore.get());
    this.syncShareUrl();
  }

  /** R / D-pad ↓ may put `car` back on its wheels: always, but in a derby only a flipped car that still runs (`mayRecoverFlipped`, no free heal): the player's and the AI's R alike. */
  protected mayRecover(car: DeformableCar): boolean {
    return !this.derbyMode || mayRecoverFlipped(car);
  }

  private garageHud(garage: Garage): GarageHud {
    const strokes = garage.strokes(garage.editing);
    const { car, person } = this.looks.mine;
    return { car: lookColours(this.carA, car), person: ownLook(person), picked: { ...person }, spray: { ...garage.tool }, undo: strokes.undoable, redo: strokes.redoable };
  }

  /** The Lab's last throw as the HUD reads it (`LabHud.shot`). */
  private labShotHud(): LabHud["shot"] {
    const s = this.lab.shot;
    if (!s) return null;
    if (s.hit === null) return { hit: null, speed: s.launch.length(), fell: s.fell.length };
    const item = s.hit === WALL ? null : this.lab.layout[s.hit]!;
    const hit = item === null ? "pegboard" : item.kind === "prop" ? item.prefab : item.kind;
    return { hit, speed: s.speedBefore, fell: s.fell.length };
  }

  /** The results reel's and the podium's part of the race HUD (docs/HIGHLIGHTS.md, docs/PODIUM.md). */
  protected abstract reelHud(): Pick<RaceHud, "reel" | "solo" | "eyes" | "shown" | "saved" | "outdated" | "autoPurge" | "podium" | "campaignReel">;
}
