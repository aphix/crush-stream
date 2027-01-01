import { decodeShare, followShare, isShareableRoom, joinsRoom, LINK_RACE_OPTIONS, type ShareState } from "../hud/share-url.ts";
import type { FreeCam } from "../present/free-cam.ts";
import { camOf } from "../present/free-cam-pose.ts";
import type { RendererKind } from "../kernel/renderer-kind.ts";
import { NET_TX } from "../net/net-ports.ts";
import { MINIGAME_MODE, THROWS_PER_SET } from "../scenes/minigame-constants.ts";
import { OWN_FIELD_SCENES, SEEDED_SCENES } from "../scenes/scene-id.ts";
import { HANDLING } from "../vehicle/vehicle-classes.ts";
import type { RendererPage } from "./engine-input.ts";
import { EngineReel } from "./engine-reel.ts";
import { carPickText, NO_CAR_PICK, NO_PERSON_PICK, parseCarPick, parsePersonPick, personPickText, type CarPick, type PersonPick } from "../match/look-data.ts";
import { KNOBS, knobValues } from "../hud/knobs.ts";
import { statId, statOfId } from "../hud/people-stats.ts";
import { ownLook } from "../present/driver-look.ts";
import { rendererOfAddress, shareHashOf } from "./bench-loop.ts";

const NO_CAR_TEXT = carPickText(NO_CAR_PICK);
const NO_PERSON_TEXT = personPickText(NO_PERSON_PICK);

/** Safari throws at an address's hundredth rewrite in ten seconds (an older one in thirty), and a spray or a dragged slider changes it every frame: past a burst of so many, one rewrite each so long (ms). */
const BAR_BURST = 20;
const BAR_EVERY_MS = 500;
/** The key `@tanstack/history` keeps a history entry's place in its stack under (`history.state`); a pushed entry carries the next one. */
const ROUTER_INDEX = "__TSR_index";

/**
 * The shareable URL (docs/CONTROLS.md): the page's `#` follows the HUD state (scene, settings that differ from the
 * defaults, the run's spawn seed, the netplay room hosted or joined), and a pasted or edited `#` sets it. The hash is
 * untrusted: `decodeShare` validates it and every value then goes through the setter the HUD uses, which clamps again.
 * The `#` is the only thing that decides what a page load starts as: nothing the last run left in localStorage
 * (only preferences live there: name, car, HUD layout, the garage's picks and spray, saved highlights) picks a scene, a setting or a room.
 */
export abstract class EngineShare extends EngineReel {
  /** Off until `attachShare` has read the page's `#`, so boot never overwrites it. */
  private shareOn = false;
  /** True while `applyShare` runs: its setters publish half-applied states the URL must not show. */
  private sharing = false;
  /** The bar's `#` as this engine last read or wrote it. */
  private barKnown = "";
  /** The renderer an address named that came while this engine was being made, when nobody listened; null: none did. */
  private askedLate: RendererKind | null = null;
  /** When (ms) the next rewrite would be due had each waited its turn, and the one that waits. */
  private barDue = 0;
  private barWaits: ReturnType<typeof setTimeout> | undefined;
  /** Off on a bench page (`attachShare`): its bench drives the player's setters to measure, and the address bar stays the bench's own. */
  private followUrl = true;

  /** The shared state as the engine holds it now. */
  private shareState(): ShareState {
    const sc = this.sceneId;
    // Race options persist after leaving the race; they are shared only while it is the scene.
    const o = sc === "race" ? this.race.options : LINK_RACE_OPTIONS;
    const p = this.pistons.config;
    return {
      // A public match's `pub-…` name is not shared by the URL (Play online finds those); only a private code is.
      room: this.net.role !== "off" && isShareableRoom(this.net.room) ? this.net.room : "",
      tx: this.net.role === "off" ? NET_TX.rtc : this.net.tx,
      scene: sc,
      // The sandbox's size always: a scene with its own field (race, range, Lab, garage...) leaves it in `sandboxCars`.
      cars: this.sandboxCars,
      smin: this.speedMin,
      smax: this.speedMax,
      night: this.stage.night,
      wet: this.stage.wet,
      weather: this.weather,
      sky: this.stage.skyMode,
      real: HANDLING.realism,
      rumble: this.rumble,
      bzoom: this.boostZoom,
      turns: this.showTurns,
      gpu: this.rendererPick,
      refl: this.reflections,
      puddle: this.puddles,
      // Automatic: the machine chose the tier (`AutoFx`), so the URL does not pin it.
      // An Ultra still loading is the pick already: a page or a renderer started again meanwhile must not lose it.
      fx: this.ultraWanted ? "ultra" : this.autoFx.auto ? null : this.cine.tier,
      fxd: this.fxDensity,
      cel: this.celLook,
      psky: this.proceduralSky,
      dots: this.halftone,
      hatch: this.hatching,
      rim: this.rimLight,
      minds: this.minds,
      speech: this.speech,
      compass: this.cityLook.compass,
      cfriends: this.cityLook.compassFriends,
      minimap: this.cityLook.minimap,
      northup: this.cityLook.northUp,
      mat: this.materialStrength,
      cont: this.contourStrength,
      candy: this.candyStrength,
      squash: this.squash,
      buckle: this.buckle,
      loop: this.looping,
      slomo: this.autoSlomo,
      orbit: this.autoRotate,
      mvol: this.musicVolume,
      evol: this.engineVolume,
      tvol: this.tyreVolume,
      cvol: this.crashVolume,
      gvol: this.glassVolume,
      wvol: this.worldVolume,
      uvol: this.uiVolume,
      ts: this.timeSetting,
      deform: this.deformMode,
      car: this.playerCar.id,
      ck: carPickText(this.looks.mine.car),
      pk: personPickText(this.looks.mine.person),
      // Fleet props of the fleet: another scene's own wall, balls and ramps are its state, not a setting (`SCENE_PROPS`).
      barrier: sc === "fleet" && this.showBarrier,
      balls: sc === "fleet" && this.showBalls,
      ramps: sc === "fleet" && this.showRamps,
      pkph: p.speedKph,
      pkg: p.massKg,
      phard: p.hardness,
      phold: p.holdCar,
      phop: p.hopSeconds,
      scars: this.stack.config.cars,
      sdrop: this.stack.config.drop,
      sgap: this.stack.config.gap,
      dkph: this.doorRig.kph,
      dkg: this.doorRig.kg,
      dside: this.doorRig.side < 0 ? "left" : "right",
      dlid: this.doorRig.lid,
      // The race's course while it is the scene, the Survival course while Survival is (one `track=`); another scene's is not a setting.
      track: sc === "survival" ? this.race.survivalId : o.trackId,
      camp: o.campaign,
      campw: o.campaignWeather,
      mode: o.mode,
      laps: o.laps,
      ai: o.aiCount,
      aggr: o.aggression,
      diff: o.aiDifficulty,
      police: o.police,
      tod: sc === "survival" ? this.race.options.timeOfDay : o.timeOfDay,
      noreset: o.noReset,
      spectate: o.spectate,
      stats: this.statsPanel(),
      tdbg: this.showTrackDebug,
      last10: this.showLastTen,
      rig: this.showRig,
      particles: this.showParticles,
      capture: this.captureTrace,
      thoughts: this.showThoughts,
      society: this.showSociety,
      most: statId(this.peopleStat),
      mg: this.minigameMode,
      mgset: this.minigameMode === MINIGAME_MODE.ringFling ? this.minigames.setLength : THROWS_PER_SET.default,
      cam: sc === "showcase" ? this.showcaseCam : null,
      seed: SEEDED_SCENES[sc] ? this.sceneSeed : null,
      ...knobValues(),
    };
  }

  /**
   * Called by every HUD publish: the page URL follows the state. A netplay client's scene is the host's, so its URL keeps the room alone.
   * Entering another scene pushes one history entry (Back returns to the scene before, with the settings it was left with); every other
   * change (a setting, a slider, a preset, a toggle) rewrites the current entry, so a session's slider moves never pile up in Back.
   */
  protected syncShareUrl(): void {
    if (!this.shareOn || this.sharing || !this.followUrl) return;
    const { pathname, search, hash } = window.location;
    if (hash !== this.barKnown) {
      // He has just changed it and `hashchange` is still to come: written over now, the address he pasted would be lost. Read here too, should a script have written it, which fires no event.
      setTimeout(this.onShareHash);
      return;
    }
    const bar = hash.replace(/^#/, "");
    const frag = followShare(this.shareState(), this.net.client, bar);
    if (frag === bar) return;
    const url = pathname + search + (frag ? `#${frag}` : "");
    const state = window.history.state as Record<string, unknown> | null;
    // No reload either way (and the router's history.state stays; a pushed entry takes the next index of its stack, which is how the router tells Back from Forward).
    if (decodeShare(frag).scene === decodeShare(bar).scene) {
      const now = performance.now();
      const due = Math.max(this.barDue, now - BAR_BURST * BAR_EVERY_MS);
      if (due > now) {
        this.barWaits ??= setTimeout(() => {
          this.barWaits = undefined;
          this.syncShareUrl();
        }, Math.ceil(due - now));
        return;
      }
      this.barDue = due + BAR_EVERY_MS;
      window.history.replaceState(state, "", url);
    } else window.history.pushState({ ...state, [ROUTER_INDEX]: (typeof state?.[ROUTER_INDEX] === "number" ? state[ROUTER_INDEX] : 0) + 1 }, "", url);
    this.barKnown = window.location.hash;
  }

  /** Every frame the showcase's free eye flies: once it has stood still a moment at a new pose, that pose goes into the URL (`cam=`), never per frame. */
  protected followShowcaseEye(free: FreeCam, wallDt: number): void {
    const stopped = this.eyeStop.frame(camOf(free), wallDt);
    if (stopped === null) return;
    this.showcaseCam = stopped;
    this.syncShareUrl();
  }

  /**
   * Set the engine to `t`, through the HUD's setters and only where it differs (the field resets once, not per
   * setting). A seed in `t` pins the spawns of every reset on the way. `boot` also does the first reset.
   */
  private applyShare(t: ShareState, boot: boolean): void {
    this.pinnedSeed = t.seed;
    this.sharing = true;
    try {
      let c = this.shareState();
      const differs = (...keys: (keyof ShareState)[]): boolean => keys.some((k) => t[k] !== c[k]);
      // A scene with its own field ignores the sandbox's car count: leave it first, so `setCarCount` below reaches the sandbox.
      if (OWN_FIELD_SCENES[c.scene] && (t.scene !== c.scene || differs("cars"))) {
        this.applyScene("fleet");
        c = this.shareState();
      }
      if (differs("cars")) this.setCarCount(t.cars);
      if (differs("smin", "smax")) this.setSpeedRange(t.smin, t.smax);
      if (differs("night")) this.setNight(t.night);
      if (differs("wet")) this.setWet(t.wet);
      // Not `setWeather`: in a campaign round with a weather of its own that would change the round's.
      this.weather = t.weather;
      if (differs("sky")) this.setSky(t.sky);
      if (differs("real")) this.setRealism(t.real);
      if (differs("rumble")) this.setRumble(t.rumble);
      if (differs("bzoom")) this.setBoostZoom(t.bzoom);
      if (differs("turns")) this.setTurns(t.turns);
      if (differs("refl")) this.setReflections(t.refl);
      if (differs("puddle")) this.setPuddles(t.puddle);
      if (differs("fxd")) this.setFxDensity(t.fxd);
      if (differs("cel")) this.setCelLook(t.cel);
      if (differs("psky")) this.setProceduralSky(t.psky);
      if (differs("dots")) this.setHalftone(t.dots);
      if (differs("hatch")) this.setHatching(t.hatch);
      if (differs("rim")) this.setRimLight(t.rim);
      if (differs("minds")) this.setMinds(t.minds);
      if (differs("speech")) this.setSpeech(t.speech);
      if (differs("compass", "cfriends")) this.setCityLook({ compass: t.compass, compassFriends: t.cfriends });
      if (differs("minimap", "northup")) this.setCityLook({ minimap: t.minimap, northUp: t.northup });
      if (differs("mat")) this.setMaterialStrength(t.mat);
      if (differs("cont")) this.setContourStrength(t.cont);
      if (differs("candy")) this.setCandyStrength(t.candy);
      if (differs("squash")) this.setSquash(t.squash);
      if (differs("buckle")) this.setBuckle(t.buckle);
      for (const k of KNOBS) if (differs(k.id)) this.setKnob(k.id, t[k.id]);
      // A tier only ever gets picked: leaving `fx=` out keeps the automatic one (or a `?fx=` bench pick).
      if (t.fx !== null && differs("fx")) this.setFxTier(t.fx);
      if (differs("ts")) this.setTimeScale(t.ts);
      if (differs("loop")) this.toggleLoop();
      if (differs("stats")) this.setStats(t.stats);
      if (differs("tdbg")) this.toggleTrackDebug();
      if (differs("last10")) this.toggleLastTen();
      if (differs("rig")) this.toggleRig();
      if (differs("particles")) this.toggleParticles();
      if (differs("capture")) this.toggleCapture();
      if (differs("thoughts")) this.toggleThoughts();
      if (differs("society")) this.toggleSociety();
      if (differs("most")) this.sortPeople(statOfId(t.most));
      if (differs("orbit")) this.toggleOrbit();
      if (differs("slomo")) this.toggleSlomo();
      if (differs("mvol")) this.setMusicVolume(t.mvol);
      if (differs("evol")) this.setEngineVolume(t.evol);
      if (differs("tvol")) this.setTyreVolume(t.tvol);
      if (differs("cvol")) this.setCrashVolume(t.cvol);
      if (differs("gvol")) this.setGlassVolume(t.gvol);
      if (differs("wvol")) this.setWorldVolume(t.wvol);
      if (differs("uvol")) this.setUiVolume(t.uvol);
      if (differs("deform")) this.toggleDeformMode();
      if (differs("car")) this.setPlayerCar(t.car);
      // A link that names no picks leaves the look this browser kept (`PlayerLooks`); one that does overrides it for the visit.
      if (differs("ck", "pk")) this.wearPicks(t.ck === NO_CAR_TEXT ? this.looks.mine.car : (parseCarPick(t.ck) ?? NO_CAR_PICK), t.pk === NO_PERSON_TEXT ? this.looks.mine.person : (parsePersonPick(t.pk) ?? NO_PERSON_PICK));
      if (differs("pkph", "pkg", "phard", "phold", "phop")) {
        this.setPistonConfig({ speedKph: t.pkph, massKg: t.pkg, hardness: t.phard, holdCar: t.phold, hopSeconds: t.phop });
      }
      if (differs("scars", "sdrop", "sgap")) this.setStackConfig({ cars: t.scars, drop: t.sdrop, gap: t.sgap });
      if (differs("dkph", "dkg", "dside", "dlid")) this.setDoorConfig({ kph: t.dkph, kg: t.dkg, side: t.dside === "left" ? -1 : 1, lid: t.dlid });
      this.enterSharedScene(t);
      if (boot || (t.seed !== null && SEEDED_SCENES[t.scene] && t.seed !== this.sceneSeed)) this.randomizeAndReset();
    } finally {
      this.pinnedSeed = null;
      this.sharing = false;
    }
    this.emitHud();
  }

  /** The scene `t` names, entered with what is its own: Survival's course and light, the fleet's props, the race's setup, the Range's mini game. */
  private enterSharedScene(t: ShareState): void {
    // An id Survival is not played on (a bare `scene=survival` carries the race's) keeps the course picked.
    if (t.scene === "survival") {
      if (this.race.active) this.raceCommand({ type: "survivalCourse", id: t.track });
      else this.race.pickSurvivalCourse(t.track);
    }
    if (t.scene !== this.sceneId) this.applyScene(t.scene);
    if (t.scene === "fleet") {
      const c = this.shareState();
      if (t.barrier !== c.barrier) this.toggleBarrier();
      if (t.balls !== c.balls) this.toggleBalls();
      if (t.ramps !== c.ramps) this.toggleRamps();
    }
    if (t.scene === "race") {
      this.raceCommand({
        type: "options",
        options: { trackId: t.track, campaign: t.camp, campaignWeather: t.campw, mode: t.mode, laps: t.laps, aiCount: t.ai, aggression: t.aggr, aiDifficulty: t.diff, police: t.police, timeOfDay: t.tod, noReset: t.noreset, spectate: t.spectate },
      });
    }
    if (t.scene === "survival") this.raceCommand({ type: "options", options: { timeOfDay: t.tod } });
    if (t.scene === "range") this.applySharedMinigame(t);
    if (t.scene === "showcase") {
      if (t.cam === null) this.showcaseCam = null;
      else if (t.cam.join() !== this.showcaseCam?.join()) this.placeShowcaseEye(t.cam);
    }
  }

  /** The Range's mini game a link names (none: the attract loop), then Ring Fling's set length, which only a running Ring Fling takes. */
  private applySharedMinigame(t: ShareState): void {
    if (t.mg !== this.minigameMode) {
      if (t.mg === null) this.exitMinigame();
      else this.startMinigame(t.mg);
    }
    if (t.mg === MINIGAME_MODE.ringFling) this.setMinigameThrowsPerSet(t.mgset);
  }

  /** The player's own look takes these picks (the garage's pickers, or a link's `ck` / `pk`): worn on the player's car and driver at once. */
  protected wearPicks(car: CarPick, person: PersonPick): void {
    this.looks.mine.car = { ...car };
    this.looks.mine.person = { ...person };
    this.restyle();
  }

  /** The player's car and the garage's standing driver in the player's look as it is now. */
  protected restyle(): void {
    const car = this.cars[this.ownCar()];
    if (car) this.dressCar(car);
    this.garage?.art.stand(ownLook(this.looks.mine.person), this.looks.mine.personSpray);
    this.emitHud();
  }

  /**
   * Boot: apply the page's `#` (this is the first sandbox reset, so the first run already uses it), then follow it. A bench page
   * (`shareHashOf`) boots on the defaults and neither reads nor writes the `#`: its bench switches the scene and pins the settings.
   */
  protected attachShare(): void {
    this.shareOn = true;
    const hash = shareHashOf(window.location.search, window.location.hash);
    this.followUrl = hash !== null;
    this.barKnown = window.location.hash;
    const named = hash === null || this.webgpuRefused !== null ? null : rendererOfAddress(window.location.search, hash);
    if (named !== this.rendererPick) this.askedLate = named;
    const t = decodeShare(hash ?? "");
    // The stored car pick arrives after this (crash-lab's effect): a `#` that names a car keeps it (`driverCarApplies`).
    this.linkNamedCar = t.car !== decodeShare("").car;
    this.arrive(t, true);
    // `?stats=1` is the panel up on FPS, for a bench page (no `#`) and a link without `stats=` alike.
    if (new URLSearchParams(window.location.search).get("stats") === "1" && this.stats === null) this.toggleStats();
    if (hash !== null) window.addEventListener("hashchange", this.onShareHash);
  }

  override onRendererPick(page: RendererPage): void {
    super.onRendererPick(page);
    if (this.askedLate !== null) void this.setRenderer(this.askedLate);
    this.askedLate = null;
  }

  protected detachShare(): void {
    this.shareOn = false;
    clearTimeout(this.barWaits);
    window.removeEventListener("hashchange", this.onShareHash);
  }

  /**
   * A `#` lands (page load or edit): its settings first, unless this browser follows a host (the host's scene wins), then its
   * room, joined as a guest when it differs from the one this browser is in. A `#` without a room never leaves one.
   */
  private arrive(t: ShareState, boot: boolean): void {
    if (!this.net.client) this.applyShare(t, boot);
    if (joinsRoom(t, this.shareState())) this.net.join(t.room, t.tx);
    this.emitHud();
  }

  /** The `#` was edited or pasted, or Back or Forward landed on another entry (our own `replaceState` fires no event). */
  private onShareHash = (): void => {
    const { pathname, search, hash } = window.location;
    if (!this.shareOn) return;
    this.barKnown = hash;
    const state = window.history.state as Record<string, unknown> | null;
    // The router's entries and ours carry their place in the stack, one he typed or pasted none. It gets the one the router takes it for, so coming back to it later is a step too.
    const stepped = typeof state?.[ROUTER_INDEX] === "number";
    if (!stepped) window.history.replaceState({ ...state, [ROUTER_INDEX]: 0 }, "", pathname + search + hash);
    const t = decodeShare(hash);
    const otherRoom = joinsRoom(t, this.shareState());
    // A step through the history keeps the renderer he has, whatever that entry was drawn with, and so does an address that names none (a room's link, a friend's on WebGL), as at a page load.
    const kind = (stepped ? null : rendererOfAddress(search, hash)) ?? this.rendererPick;
    // The engine built on the other renderer reads the whole `#` itself, its room too.
    if (this.takeRenderer(kind, otherRoom)) this.rendererPage?.build(kind);
    else this.arrive(t, false);
  };
}
