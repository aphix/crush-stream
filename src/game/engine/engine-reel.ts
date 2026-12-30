import { carClass } from "../vehicle/vehicle-classes.ts";
import { applyCarFinish, finishForTier } from "../vehicle/car-finish.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { carLayout } from "../net/car-pose.ts";
import { decodeSaved, encodeSaved, fitClips, packReel, unpackReel } from "../net/reel-codec.ts";
import { MSG } from "../net/codec.ts";
import { messageParts } from "../net/message-parts.ts";
import { clipTitle, DERBY_CLIP, type HighlightClip } from "../match/highlights.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-constants.ts";
import type { FlagClip, RaceCommand, RaceHud, ReelCoverId, ViewBox } from "../match/types.ts";
import { RESULTS_DELAY } from "./engine-race.ts";
import { TRAFFIC_NAME } from "./engine-race-field.ts";
import { lookColours, wearCarLook } from "../present/car-look.ts";
import { NO_CAR_PICK } from "../match/look-data.ts";
import { coverLens, type ReelDirector } from "./engine-highlights.ts";
import { autoPurge, deleteSaved, listSaved, loadSaved, purgeOutdated, saveClip, setAutoPurge } from "./highlight-store.ts";
import { EngineInput } from "./engine-input.ts";
import { CAMPAIGN_REEL_CLIPS, CampaignReel } from "../match/campaign-reel.ts";
import type { PodiumDirector } from "./engine-podium.ts";

/** The trace's `camera.rig` while a crash cut holds the camera. */
const CRASH_CAM_RIG = "crash-cam";

/** The engine's crash highlights layer (docs/HIGHLIGHTS.md): the reel's start, its commands, saved clips. */
export abstract class EngineReel extends EngineInput {
  /** The results reel and its solo view. */
  protected abstract readonly highlights: ReelDirector;
  /** The podium over the course (docs/PODIUM.md). */
  protected abstract readonly podium: PodiumDirector;
  /** The clips of the campaign running, kept round to round (`CampaignReel`) for the finale's reel option. */
  private readonly campaignClips = new CampaignReel();
  /** The finale's podium was raised by itself for the standings now up (it comes once; the sheet's Podium button raises it again). */
  private finaleShown = false;
  /** The camera's field of view before the reel took it. */
  protected reelFov: number | null = null;
  /** `listSaved()` and the auto-purge preference, re-read after a save, a delete, a purge or a change of the preference. */
  private savedList: Pick<RaceHud, "saved" | "outdated" | "autoPurge"> | null = null;
  /** Each panel's box on the page (`reelCover`), null: not open. */
  private readonly covers: Record<ReelCoverId, ViewBox | null> = { sheet: null, standings: null };
  /** The reel drew last frame (`reelFrame`): the lens frames the part of the view the panels leave free. */
  private reelOn = false;

  /** Race over (host or offline) `since` wall s ago: the reel from the results' first moment. Every peer, this one too, replays the decoded bytes. Settles once the reel is set (or dropped: the race moved on, or it failed). */
  protected async startReel(clips: readonly HighlightClip[], since: number): Promise<void> {
    if (clips.length === 0 || this.net.client) return;
    if (this.race.inCampaign) this.campaignClips.note(clips);
    const lay = carLayout(this.cars[0]!);
    const reel = { seed: (Math.random() * 2 ** 32) >>> 0, clips: fitClips(clips) };
    if (reel.clips.length < clips.length) console.warn(`Crush Stream: ${clips.length - reel.clips.length} clips left out of a reel that is too big`);
    const startAt = performance.now() / 1000 + RESULTS_DELAY - since;
    try {
      const msg = await packReel(reel, startAt);
      if (!this.race.active || this.race.phase !== "finished") return;
      for (const part of messageParts(MSG.reelPart, msg)) this.net.sendReliable(part);
      const got = await unpackReel(msg, lay);
      if (this.race.active && this.race.phase === "finished") this.highlights.play(got.reel, got.startAt);
    } catch (err: unknown) {
      console.error("Crush Stream highlight reel failed", err);
    }
  }

  protected reelCommand(cmd: RaceCommand): boolean {
    const r = this.highlights;
    switch (cmd.type) {
      case "reelView":
        this.cine.direct(this.camera, 0, false);
        r.view(cmd.clip, performance.now() / 1000);
        return true;
      case "reelEyes":
        this.cine.direct(this.camera, 0, false);
        if (cmd.clip !== undefined) r.view(cmd.clip, performance.now() / 1000);
        r.nextEyes();
        this.emitHud();
        return true;
      case "reelBack":
        this.cine.direct(this.camera, 0, false);
        r.back();
        return true;
      case "reelCover":
        this.covers[cmd.id] = cmd.cover;
        this.fitLens();
        return true;
      case "reelSave": {
        const clip = r.clip(cmd.clip);
        if (!clip) return true;
        const course = this.race.courses.find((c) => c.id === clip.trackId)?.name ?? clip.trackId;
        void saveClip(clip, course).then((res) => {
          // Shown on the clip's row: "Saved", or why it was not (never a button that silently does nothing).
          r.markSaved(cmd.clip, res);
          this.savedList = null;
          this.emitHud();
        });
        return true;
      }
      case "savedPlay":
        void this.playSaved(cmd.key);
        return true;
      case "savedDelete":
        deleteSaved(cmd.key);
        this.savedList = null;
        return true;
      case "savedPurge":
        purgeOutdated();
        this.savedList = null;
        return true;
      case "savedAutoPurge":
        setAutoPurge(cmd.on);
        this.savedList = null;
        return true;
      case "podium":
        if (cmd.on) this.raisePodium();
        else this.lowerPodium();
        return true;
      case "campaignReel":
        void this.playCampaignReel();
        return true;
      case "start":
      case "campaign":
      case "retry":
      case "next":
      case "quit":
        // Leaving the results: the cars go back before the race moves them. A campaign's kept highlights go with the campaign that ends or the one that begins.
        if (cmd.type === "start" || cmd.type === "campaign" || cmd.type === "quit") this.campaignClips.clear();
        this.stopReel();
        return false;
      default:
        return false;
    }
  }

  protected stopReel(): void {
    this.podium.lower();
    this.highlights.stop();
    this.cine.direct(this.camera, 0, false);
  }

  /** Raise the podium of what is finished over the course (the results' top three, a finished campaign's standings), unless it is up. */
  private raisePodium(): void {
    const finish = this.race.podium();
    if (!finish || this.podium.open) return;
    if (this.podium.raise(finish.places, finish.kind, finish.title)) this.highlights.showPodium(this.podium);
  }

  private lowerPodium(): void {
    this.podium.lower();
    this.highlights.endPodium();
  }

  /** A campaign's finale (its standings up after the last round) raises the podium by itself, once. */
  private raiseFinale(): void {
    if (!this.race.campaignFinale) {
      this.finaleShown = false;
      return;
    }
    if (this.finaleShown) return;
    this.finaleShown = true;
    this.raisePodium();
  }

  /**
   * The bench's replay (docs/PERF_BENCH.md): `clip` played as the highlight reel from this frame on, as the results reel plays it (the
   * same pack and unpack every peer's reel takes). Returns the clip's size on the wire; a restart each call.
   */
  async playBenchReel(clip: HighlightClip): Promise<number> {
    const msg = await packReel({ seed: 1, clips: [clip] }, 0);
    const got = await unpackReel(msg, carLayout(this.cars[0]!));
    this.highlights.play(got.reel, performance.now() / 1000);
    return msg.length;
  }

  /** The bench's replay over: the cars and the crash clock as the race had them. */
  stopBenchReel(): void {
    this.stopReel();
  }

  /** The reel's sim step ms since the last read (`ReelDirector.takeStepMs`). */
  takeReelStepMs(): number {
    return this.highlights.takeStepMs();
  }

  /** Setup menu: a saved highlight alone, on its course and its cars' looks; the setup field comes back after. */
  private async playSaved(key: string): Promise<void> {
    const text = loadSaved(key);
    const refused = text === null ? "corrupt" : await this.playClip(text);
    if (refused !== null) console.warn(`Saved highlight cannot replay here: ${refused}`);
  }

  /** Saved clip `text` alone, in the scene it was cut in (the race's setup menu, for a course's). Why it cannot play, else null. */
  async playClip(text: string): Promise<string | null> {
    const clip = await decodeSaved(text, carLayout(this.cars[0]!));
    if (typeof clip === "string") return clip;
    const isCourse = clip.trackId !== OPENWORLD_ID && clip.trackId !== DERBY_CLIP;
    const isThere = isCourse ? this.race.active && this.race.menu === "setup" : clip.trackId === DERBY_CLIP ? this.derbyMode : this.showOpenWorld;
    if (!isThere) return "scene";
    const undo = isCourse ? this.dressForClip(clip) : this.dressCars(clip);
    this.highlights.viewSaved(clip, performance.now() / 1000, () => {
      undo();
      if (isCourse) this.leaveClipCourse();
    });
    this.emitHud();
    return null;
  }

  /**
   * A finished campaign's best clips from all its courses (`CampaignReel.top`), each once and in order on its own course, then the setup menu. Leaving the campaign
   * is part of it: its standings are gone, so the reel option is not offered where the campaign is shared (a room). A tap, Esc or B leaves the reel at once.
   */
  private async playCampaignReel(): Promise<void> {
    if (!this.race.campaignFinale || this.net.role !== "off") return;
    const clips = this.campaignClips.top(this.race.campaignWinners());
    if (clips.length === 0) return;
    this.lowerPodium();
    this.raceCommand({ type: "quit" });
    if (!this.race.active || this.race.menu !== "setup") return;
    const undo: (() => void)[] = [];
    for (const clip of clips) {
      undo.push(this.dressForClip(clip));
      const ended = await new Promise<boolean>((resolve) => this.highlights.viewSaved(clip, performance.now() / 1000, resolve, 1));
      if (!ended) break;
    }
    for (const putBack of undo.reverse()) putBack();
    this.leaveClipCourse();
    this.emitHud();
  }

  /** The setup menu's field on `clip`'s course, its cars as that race had them (body and class, the rivals' spray); the returned call puts the cars' looks back. */
  private dressForClip(clip: HighlightClip): () => void {
    this.race.command({ type: "program", options: { trackId: clip.trackId } });
    this.race.reset();
    return this.dressCars(clip);
  }

  private dressCars(clip: HighlightClip): () => void {
    this.ensureCars(Math.max(this.carCount, ...clip.cars.map((c) => c.slot + 1)));
    const looks = clip.cars.map((c) => ({ slot: c.slot, style: this.cars[c.slot]!.style.id, cls: carClass(this.cars[c.slot]!) }));
    for (const c of clip.cars) this.matchCar(c.slot, c.style, c.cls);
    // The racers of the recording wear what they wore in that race (`clip.look`); a look this browser holds (its own car's) and the traffic stay as dressed.
    const rivals = clip.cars.filter((c) => c.name !== TRAFFIC_NAME && this.looks.of(c.slot, this.ownCar()) === null);
    for (const c of rivals) {
      const car = this.cars[c.slot]!;
      wearCarLook(car, NO_CAR_PICK, this.rivals.of(clip.look, c.slot, lookColours(car, NO_CAR_PICK).body));
      applyCarFinish(car.group, finishForTier(this.cine.tier));
    }
    return () => {
      for (const l of looks) this.matchCar(l.slot, l.style, l.cls);
      // The setup field has no race, so the cars are bare again.
      for (const c of rivals) this.dressCar(this.cars[c.slot]!);
    };
  }

  /** The course a clip was played on is let go: the setup menu's own course and field come back. */
  private leaveClipCourse(): void {
    this.race.command({ type: "program", options: null });
    this.race.reset();
  }

  /** Per frame: the reel's lens while it plays; once the reel is over, the camera's lens comes back. */
  protected reelFrame(on: boolean): void {
    this.raiseFinale();
    if (on !== this.reelOn) {
      this.reelOn = on;
      // A free eye parked before the reel would hold the camera over an empty road while the clip plays; the reel's shots take it at its start (View flies over it again).
      if (on) this.view.leaveFree();
      this.fitLens();
    }
    if (!on) this.highlights.giveLens(this.camera);
    if (on || this.reelFov === null) return;
    this.camera.fov = this.reelFov;
    this.camera.updateProjectionMatrix();
    this.reelFov = null;
  }

  protected fitLens(): void {
    const open = this.reelOn ? Object.values(this.covers).filter((c) => c !== null) : [];
    coverLens(this.camera, this.canvas.getBoundingClientRect(), open);
  }

  protected reelHud(): Pick<RaceHud, "reel" | "solo" | "eyes" | "shown" | "saved" | "outdated" | "autoPurge" | "podium" | "campaignReel"> {
    this.savedList ??= { ...listSaved(), autoPurge: autoPurge() };
    const reel = this.race.campaignFinale && this.net.role === "off" ? Math.min(CAMPAIGN_REEL_CLIPS, this.campaignClips.clips.length) : 0;
    return { ...this.highlights.hud(), ...this.savedList, podium: this.podium.hud(reel), campaignReel: reel };
  }

  /**
   * The clip `id` (`RaceHud.shown`, as it was when the [!] button was drawn) in the form a flag sends: the clip as the game saves it, its
   * title and course, and how it came. Null once the director no longer holds that clip (another reel, or its view ended): a flag never
   * falls on the clip that came next.
   */
  async flagClip(id: number): Promise<FlagClip | null> {
    const held = this.highlights.clipById(id);
    if (!held) return null;
    const { clip, from } = held;
    const course = this.race.courses.find((c) => c.id === clip.trackId)?.name ?? clip.trackId;
    return { title: clipTitle(clip), course, from, clip: await encodeSaved(clip) };
  }

  /** Which rig holds the camera, mirroring `aimRigs`' and `updateCamera`'s precedence from the state they read (the trace's `camera.rig`). */
  protected cameraRig(): string {
    if (this.view.flying) return "free";
    if (this.highlights.playing) return this.podium.open ? "podium" : this.cine.cutting ? CRASH_CAM_RIG : "reel";
    const followed = this.followedCar();
    const shown = followed?.group.visible === true;
    if (shown && this.view.rear) return "rear-view";
    if (this.ragdolls.rideAlong && (this.showRange || !this.cine.holding)) return "ragdoll";
    if (this.cine.cutting) return CRASH_CAM_RIG;
    const fp = followed?.group.position;
    if (followed && fp && (followed.falling || followed.vaporized || (fp.y < -0.01 && activeGround().heightAt(fp.x, fp.z, fp.y) === NO_FLOOR))) return "fall-watch";
    if (shown && this.seat.mode === "drive") return `drive-${this.seat.view}`;
    const spec = this.view.specView(this.followsInChaseView);
    if (shown && spec !== "orbit") return `spectate-${spec}`;
    return this.view.userFramed ? "orbit-user" : "orbit";
  }
}
