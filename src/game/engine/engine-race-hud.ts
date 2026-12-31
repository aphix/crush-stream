import type { DeformableCar } from "../vehicle/car.ts";
import { NO_DRIFT, type DriftView } from "../vehicle/car-drive.ts";
import { carGauge, gaugeDrift, gaugeLevel, gaugeMeter } from "../match/car-view.ts";
import { clamp } from "../kernel/scalar.ts";
import { surfaceAt } from "../ai/race-ai.ts";
import { brakeCueAt } from "../ai/brake-cue.ts";
import { inCorridor, projectPath, type Projection, type TrackPath } from "../world/track.ts";
import type { Bend } from "../world/track-bends.ts";
import { carClass, classStats, tyreGrip } from "../vehicle/vehicle-classes.ts";
import { RACE_MODE, type RaceHud, type RaceHudRow, type RaceView } from "../match/types.ts";
import { withCourseWeather } from "../match/campaign.ts";
import { podiumPlaces, type PodiumPlace } from "../match/podium.ts";
import type { RaceSession } from "../match/session.ts";
import type { WeatherChoice } from "../world/openworld/weather.ts";
import type { CarDamage } from "./car-damage.ts";
import { RaceWatch } from "./engine-race-watch.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-course.ts";

/** How high over the course's start line the podium floats (m): clear of the tallest props and the tracks' decks, low enough that the course reads below it. */
const PODIUM_HOVER = 40;

/** A police unit's boost meter as the gauge shows it: always full (police boost with no meter, `cop-brain.ts`). */
const POLICE_METER = 1;

const NO_BENDS: readonly Bend[] = [];
/** Along the road faster than this (m/s) a car goes somewhere; slower it stands, slides or turns round. */
const DRIVES = 3;

/** What a race shows and where its menus lead: the HUD read model, the boost meters, the next-course flow and the setup menu. */
export abstract class RaceHudLayer extends RaceWatch {
  /** How far the hold of this browser's reset control is, 0–1 (`ResetHold.fill`): the input layer writes it each frame, the HUD's fill reads it. */
  holdFill = 0;

  /**
   * Car `id`'s boost meter as its driver keeps it (0-1): this browser's seat, the race AI where this browser runs it, a police unit's
   * always full, else what netplay heard (a peer's own meter; on a client, the host's). Null for a car with no nitrous: traffic, nobody heard.
   */
  meterOf(id: number): number | null {
    if (this.free) return id === this.self ? this.host.seat.boost : this.host.heardMeter(id);
    if (this.seatDrives(id)) return this.host.seat.boost;
    if (this.aiDrives(id) && this.brain) return this.brain.meter[id]!;
    if (id >= this.policeFrom && id < this.host.live().length) return POLICE_METER;
    return this.host.heardMeter(id);
  }

  /** Car `id`'s slide as the HUD shows it: this browser's seat keeps it (the same cars `meterOf` reads the seat's meter for), every other car has none. A copy: the seat goes on writing its own. */
  private driftOf(id: number): DriftView {
    return (this.free ? id === this.self : this.seatDrives(id)) ? gaugeDrift(this.host.seat.drift) : NO_DRIFT;
  }

  /** The braking cue (0..1) for a car at `pr` on the main loop: its forward speed against what the planned braking allows for a corner ahead. No allocation. */
  private brakeCue(car: DeformableCar, path: TrackPath, pr: Readonly<Projection>): number {
    const along = car.velocity.x * car.fwdFlat.x + car.velocity.z * car.fwdFlat.z;
    const cls = classStats(carClass(car));
    return brakeCueAt(path, cls, pr.s, along, tyreGrip(cls.tyre, surfaceAt(path, pr.k)));
  }

  /** Whether `car`, at `pr` on the main loop, goes against the course's way: a race has one, a Survival run goes by where he last drove. */
  private goesBack(s: RaceSession, car: DeformableCar, path: TrackPath, pr: Readonly<Projection>): boolean {
    const along = car.velocity.x * path.tx[pr.k]! + car.velocity.z * path.tz[pr.k]!;
    if (!s.endless) this.wentBack = false;
    else if (Math.abs(along) > DRIVES) this.wentBack = along < 0;
    return this.wentBack;
  }
  private wentBack = false;

  /** Where on the main loop the watched car was last, and which car that was: a guest's rules keep no place (`seg` stays -1), and at a crossing the nearest road alone may be the other one. */
  private viewSeg = -1;
  private viewSegOf = -1;

  /** The race's part of the HUD read model; the engine adds the weather and the reel's (`reel`, `solo`, `eyes`, `shown`, `saved`, `outdated`, `autoPurge`). */
  hud(): Omit<RaceHud, "weather" | "reel" | "solo" | "eyes" | "shown" | "saved" | "outdated" | "autoPurge" | "podium" | "campaignReel"> {
    const s = this.session;
    const tr = this.track;
    const cars = this.host.live();
    const seat = this.host.seat;
    const standings: RaceHudRow[] = [];
    let you: RaceHud["you"] = null;
    if (s) {
      for (const id of s.order()) {
        const c = s.cars[this.rowOf[id]!]!;
        const win = s.winnerId == null ? null : s.cars[this.rowOf[s.winnerId]!]!;
        // A finisher a lap or more down has no time gap; the HUD shows its laps behind.
        const gap =
          c.place === 1
            ? null
            : c.status === "finished" && c.finishTime != null && win?.finishTime != null
              ? c.lap < s.laps
                ? null
                : c.finishTime - win.finishTime
              : c.split;
        standings.push({
          id,
          name: c.name,
          place: c.place,
          lap: c.lap,
          status: c.status,
          gap,
          bestLap: c.bestLap,
          you: c.kind === "player",
          watched: seat.mode !== "global" && seat.carIndex === id,
        });
      }
      const me = this.entrants[this.self]?.kind === "player" ? s.cars[this.rowOf[this.self]!] : undefined;
      if (me) {
        you = {
          id: this.self,
          place: me.place,
          lap: Math.min(s.laps, me.lap + 1),
          status: me.status,
          wrongWay: me.wrongWay,
          missed: me.missed && me.status === "racing",
          respawnIn: me.respawnAt == null ? null : Math.max(0, me.respawnAt - s.time),
          finishTime: me.finishTime,
          busted: me.bustedAt != null,
          driverOut: cars[this.self]?.driverOut != null,
        };
      }
    }
    const id = seat.mode === "global" ? -1 : seat.carIndex;
    const car = s && id >= 0 ? cars[id] : undefined;
    let view: RaceView | null = null;
    if (s && car) {
      const c = id < this.entrants.length ? s.cars[this.rowOf[id]!] : undefined;
      // Race distance covered: the rules' own ranking measure (`progress`), a finisher's all of it.
      const total = s.laps * s.track.length;
      const done = c === undefined ? 0 : c.status === "finished" ? 1 : clamp(c.progress / total, 0, 1);
      const cops = c !== undefined ? (this.police?.copsOn(id) ?? 0) : 0;
      const { path } = s.track;
      const last = this.viewSegOf === id ? this.viewSeg : -1;
      const at = projectPath(path, car.group.position.x, car.group.position.z, this.seg[id]! >= 0 ? this.seg[id]! : last, this.proj);
      this.viewSeg = at.k;
      this.viewSegOf = id;
      const asking = c !== undefined && this.mine(id) && !this.host.afoot(id) && !this.spectating && this.menu === null && s.phase === "racing" && c.status === "racing";
      view = {
        id,
        racer: c
          ? {
              place: c.place,
              lap: Math.min(s.laps, c.lap + 1),
              lapTime: s.phase === "racing" && c.status !== "finished" ? Math.max(0, s.time - c.lapStart) : 0,
              lastLap: c.lapTimes.length > 0 ? c.lapTimes[c.lapTimes.length - 1]! : null,
              bestLap: c.bestLap,
              split: c.split,
              drafting: c.draft > 0,
              done: s.endless ? null : done,
              toGo: s.endless ? null : (1 - done) * total,
            }
          : null,
        ...carGauge(car),
        brakeCue: gaugeLevel(this.brakeCue(car, path, at)),
        along: inCorridor(path, at) ? at.s : undefined,
        isBack: this.goesBack(s, car, path, at),
        boost: gaugeMeter(this.meterOf(id)),
        drift: this.driftOf(id),
        chase: c !== undefined && c.status === "racing" && (cops > 0 || c.stopped > 0) ? { cops: Math.max(1, cops), hold: Math.min(1, c.stopped / s.bustTime), left: Math.max(0, s.bustTime - c.stopped) } : null,
        // R / D-pad ↓ acts unless `requestRespawn` refuses it (a menu is up, spectating), he is out of the car on foot, or the rules do (no-reset race, not racing); holding it acts wherever `holdReset` does: a no-reset race too, not Survival.
        canReset: asking && !s.noReset,
        canHold: asking && !s.endless,
        resetHold: gaugeLevel(this.holdFill),
      };
    } else if (!s && id >= 0 && this.free && tr?.id === OPENWORLD_ID && !this.host.afoot(id)) {
      view = this.roamingView(id, cars[id]);
    }
    const winner = s && s.winnerId != null ? s.cars[this.rowOf[s.winnerId]!]!.name : null;
    const watched =
      this.spectating && seat.carIndex >= 0 ? (this.entrants[seat.carIndex]?.name ?? (seat.carIndex >= this.policeFrom ? "Police" : null)) : null;
    return {
      menu: this.menu,
      mode: this.campaign ? RACE_MODE.campaign : RACE_MODE.single,
      options: { ...this.options },
      courses: this.courses,
      survivalCourses: this.survivalCourses,
      survivalCourse: this.survivalId,
      phase: s ? s.phase : null,
      trackName: tr ? tr.name : "",
      laps: s ? s.laps : this.rules.laps,
      noReset: s ? s.noReset : this.rules.noReset,
      time: s ? s.time : 0,
      you,
      view,
      bends: s ? s.track.bends : NO_BENDS,
      lapLength: s ? s.track.length : 0,
      field: s ? s.cars.length : this.rules.aiCount + 1,
      standings,
      spectating: watched,
      auto: this.auto && watched !== null,
      winnerName: winner,
      winBy: s ? s.winBy : null,
      results: s && s.phase === "finished" ? s.results() : null,
      campaign: this.campaign ? this.campaign.snapshot() : null,
      nextCourse: this.nextCourseName(),
      fullUi: this.fullUi,
      survival: this.survivalHud(),
      team: s ? s.team() : null,
    };
  }

  /**
   * The driven or followed car roaming the open world (its free roam has no session): the drive cluster Survival shows (speed, gear, revs, damage,
   * boost, slide) and none of a run's readouts, so no place, lap, clock or bust strip; no reset prompt, as before. None while the player is out of it on foot.
   */
  private roamingView(id: number, car: DeformableCar | undefined): RaceView | null {
    if (car === undefined) return null;
    return { id, racer: null, ...carGauge(car), brakeCue: 0, boost: gaugeMeter(this.meterOf(id)), drift: this.driftOf(id), chase: null, canReset: false };
  }

  protected next(): void {
    if (this.menu === "results") {
      if (this.campaign) {
        // A team that did not win its event plays it again: the round counts once a human finishes first.
        if (this.session?.team()?.won === false) {
          this.start(this.campaign.trackId!, this.campaign.grid());
          return;
        }
        if (this.session) this.campaign.record(this.session.results());
        this.menu = "standings";
        return;
      }
      const id = this.nextTrackId();
      if (id) this.start(id, this.defaultGrid());
      return;
    }
    if (this.menu === "standings" && this.campaign) {
      if (this.campaign.done) {
        this.toSetup();
        return;
      }
      this.pegCampaign();
      this.start(this.campaign.trackId!, this.campaign.grid());
    }
  }

  /**
   * Netplay host, a campaign round has ended: moves on from wherever the room is, as the host's own Next presses would (results: the round
   * is scored, or replayed when no human won it; standings: the next round, or after the last the setup menu). Nothing without one.
   */
  advance(): void {
    if (!this.campaign || this.session?.phase !== "finished") return;
    if (this.menu !== "standings") {
      this.menu = "results";
      this.next();
    }
    if (this.menu === "standings") this.next();
  }

  /** The weather the course in play has of its own in the campaign that runs; null with none. */
  get roundWeather(): WeatherChoice | null {
    return (this.campaign && this.track && this.options.campaignWeather[this.track.id]) ?? null;
  }

  /** A weather picked while a campaign round with one of its own runs is that round's (`auto`: the campaign's again); false where no such round runs. */
  pickRoundWeather(choice: WeatherChoice): boolean {
    if (this.roundWeather === null || this.track === null) return false;
    this.options = { ...this.options, campaignWeather: withCourseWeather(this.options.campaignWeather, this.track.id, choice) };
    this.syncRules();
    return true;
  }

  /** A campaign is running or just over (its standings still up). */
  get inCampaign(): boolean {
    return this.campaign !== null;
  }

  /** The campaign is over and its standings are up: the finale, which the podium opens on by itself. */
  get campaignFinale(): boolean {
    return this.campaign?.done === true && this.menu === "standings";
  }

  /** The car ids of the campaign's top three, who the campaign reel's ranking leans toward (`WINNER_LEAN`). */
  campaignWinners(): ReadonlySet<number> {
    return new Set(podiumPlaces(this.campaign?.standings() ?? []).map((p) => p.id));
  }

  /** The podium of what is finished: a finished campaign's standings, else the race's results; null while the race runs. */
  podium(): { kind: "race" | "campaign"; title: string; places: PodiumPlace[] } | null {
    if (this.campaignFinale) return { kind: "campaign", title: "Championship", places: podiumPlaces(this.campaign!.standings()) };
    const s = this.session;
    return s && s.phase === "finished" ? { kind: "race", title: this.track?.name ?? "", places: podiumPlaces(s.results()) } : null;
  }

  /** Racer `id`'s damage as the race ended (the podium's car shows it); null before one has. */
  endedDamage(id: number): CarDamage | null {
    return this.ended.of(id);
  }

  /** Where the podium floats: over the course's start line, `PODIUM_HOVER` m above it. Null without a course. */
  podiumSpot(): { x: number; y: number; z: number } | null {
    const slot = this.track?.gridSlot(0);
    return slot ? { x: slot.x, y: slot.y + PODIUM_HOVER, z: slot.z } : null;
  }

  /** Each rival keeps the aggression it rolled when the campaign began. */
  private pegCampaign(): void {
    if (!this.campaign) return;
    for (const r of this.campaign.standings()) {
      const e = this.entrants[r.id];
      if (e?.kind === "ai") e.aggression = r.aggression;
    }
  }

  private nextTrackId(): string | null {
    if (!this.track || this.courses.length < 2) return null;
    const i = this.courses.findIndex((c) => c.id === this.track!.id);
    return this.courses[(i + 1) % this.courses.length]!.id;
  }

  private nextCourseName(): string | null {
    if (this.campaign) {
      if (this.menu === "results") return "Standings";
      const id = this.campaign.trackId;
      return id ? (this.courses.find((c) => c.id === id)?.name ?? null) : null;
    }
    const id = this.nextTrackId();
    return id ? (this.courses.find((c) => c.id === id)?.name ?? null) : null;
  }

  /** Setup menu: the chosen course with the field parked on its grid, no race running. In Survival (`enter(true, false, true)`): the Survival menu, the picked Survival course's start, no run. */
  protected toSetup(): void {
    this.campaign = null;
    this.setProgram(null);
    this.session = null;
    this.brain = null;
    this.traffic = null;
    this.police = null;
    this.spectating = false;
    this.auto = false;
    this.menu = this.survival ? "survival" : "setup";
    this.host.setPaused(false);
    this.host.seat.clear();
    this.park();
  }
}
