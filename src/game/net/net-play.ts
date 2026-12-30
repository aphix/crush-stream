import type { DeformableCar } from "../vehicle/car.ts";
import { applyDrive, idleDrive, type DriveInput } from "../vehicle/car-drive.ts";
import { HANDLING } from "../vehicle/vehicle-classes.ts";
import type { Ejection } from "../vehicle/ejection.ts";
import {
  ensureFrames,
  makeSnapshot,
  MSG,
  NET_VERSION,
  INPUT_HOLD,
  INPUT_RESPAWN,
  INPUT_RESET,
  readInput,
  writeInput,
  writeRace,
  raceKey,
  writeSnapshot,
  writeWreck,
  Writer,
  writeDerby, packEject, MAX_PLAYLIST, type GameKind, type LobbyGate,
} from "./codec.ts";
import { NET_TX, PHASES, type CourseMenu, type CrowdLink, type HostRoom, type MatchStage, type NetGame, type NetRace, type NetRole, type NetStatus, type NetTx, type PublicKind } from "./net-ports.ts";
import { cleanName } from "../match/types.ts";
import { packLook, readLook } from "./look-codec.ts";
import { RtcTransport } from "./rtc-transport.ts";
import { BroadcastTransport, type NetTransport } from "./transport.ts";
import { NetPlayClient } from "./net-play-client.ts";
import { readCarPose } from "./car-pose.ts";
import { packRoster } from "./roster-codec.ts";
import { packCrowd } from "./crowd-codec.ts";
import { ActInbox } from "./act-link.ts";
import { packSeats, SEATS_NOTICE } from "./seats-codec.ts";
import { SeatsOutbox } from "./seats-link.ts";
import { PropsOutbox, writeProps } from "./props-link.ts";
import { ACT, type Act } from "./act-codec.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-course.ts";
import { ROOM_MAX } from "../../lib/multiplayer/rooms.ts";
import { fetchRooms, findMatch, matchStage, publicMeta, publicRoomName, WEAK_AI, WEAK_DERBY_FIELD, type MatchDeps } from "./matchmaking.ts";
import {
  BETWEEN_ROUNDS_S, DEFAULT_MIN_PLAYERS,
  HELLO_EVERY, HOLD_EVERY_MS, INPUT_STALE_MS, KEYFRAME_EVERY, LOBBY_S,
  PUBLIC_DERBY_FIELD, RACE_EVERY, REDUNDANT, REFUSED, RESULTS_HOLD, ROOM_NOTICE_MS, SEND_HZ, SLOT_GRACE_MS,
} from "./net-constants.ts";
import { writeDrive } from "./drive-wire.ts";

/** The name a player who typed none carries (`RaceDirector.playerName`): the roster shows such a player as "Host" or "Player N" instead. */
const DEFAULT_NAME = "You";

/** A roster name as every peer's list shows it: the cleaned name, or `fallback` for a player who typed none. */
function shownName(name: string, fallback: string): string {
  const clean = cleanName(name);
  return clean && clean !== DEFAULT_NAME ? clean : fallback;
}

/** Opens this peer's link to a room: `role` is the roster tag the relay knows it by. */
type Connect = (tx: NetTx, room: string, id: string, role: "host" | "client", meta: () => string) => NetTransport;

const connectDefault: Connect = (tx, room, id, role, meta) => (tx === NET_TX.rtc ? new RtcTransport(room, id, role, meta) : new BroadcastTransport(room, id));

/** Test seams: the link (default WebRTC or BroadcastChannel), the clock (ms, default `performance.now`) and the matchmaker's pauses and dice. */
interface NetPlayOptions {
  connect?: Connect;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

/**
 * Host-authoritative netplay. The host simulates and broadcasts snapshots; each client drives one car
 * by sending its seat's shaped `DriveInput` (the client half is `NetPlayClient`).
 */
export class NetPlay extends NetPlayClient {
  role: NetRole = "off";
  private readonly connect: Connect;
  tx: NetTx = NET_TX.bc;
  /** The running public search's token: a newer search, or `leave`, cancels it. */
  private finder = 0;
  /** `now()` when the player's own search found the relay out of reach. */
  private unreachableAt = -Infinity;
  private derbyField = PUBLIC_DERBY_FIELD;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly scratch = new Writer(4096);
  private statAcc = 0;
  private snapHz = 0;
  private bytesPerSec = 0;

  // Host
  private seq = 0;
  private keyframeDue = false;
  /** Peer id → car. */
  private readonly slots = new Map<string, number>();
  /** Host: the roster of who drives which car changed and the guests have not been told. */
  private rosterDirty = false;
  /** Peer id → the name its hello carried (cleaned; "" when none). */
  private readonly names = new Map<string, string>();
  /** Peers whose hello carried this build's version: their input may (re)claim a car. */
  private readonly vetted = new Set<string>();
  /** Host: each seated player's `MSG.look` as relayed (its car byte set), by car; a guest joining later gets every one. */
  private readonly looks = new Map<number, Uint8Array<ArrayBuffer>>();
  /** Peer id → `now()` of its last message: a peer off the transport keeps its car until this is `SLOT_GRACE_MS` old. */
  private readonly heardAt = new Map<string, number>();
  private readonly inputs: DriveInput[] = [];
  private readonly hasInput: boolean[] = [];
  /** Per car: `now()` its input last arrived. */
  private readonly inputAt: number[] = [];
  /** `readInput`'s meter out-slot. */
  private readonly inMeter = new Float64Array(1);
  /** Host: the acts guests send (`MSG.act`), numbered per peer so a replay is dropped. */
  private readonly actsIn = new ActInbox();
  /** Host: tells when the seat table changed since its last message (`MSG.seats`). */
  private readonly seatsOut = new SeatsOutbox();
  /** Host: tells when the course's props changed since their last message (`MSG.props`). */
  private readonly propsOut = new PropsOutbox();
  /** The peer whose act `carriesOutAct` is carrying out: a get-in or get-out is answered to it alone. */
  private actFrom = "";
  private readonly carriesOutAct = (actor: number, act: Act): void => this.answerAct(this.actFrom, act, this.game.hearAct(actor, act));
  /** Hidden host: the heartbeat timer telling guests it is only paused. */
  private holdTimer: ReturnType<typeof setInterval> | undefined;
  private readonly out = makeSnapshot();
  private readonly lastWreck: Uint8Array[] = [];
  private readonly lastWreckLen: number[] = [];
  private readonly wreckChangedAt: number[] = [];
  /** The `raceKey` of the last race message sent. */
  private raceSent = "";
  /** Host: numbers in the crowd's event log when its last message went out, and its newest event's second: a longer log sends at once, and so does a full one (it stays as long) with a newer event. */
  private crowdLogSent = 0;
  private crowdNewestSent = 0;

  /** Host: seconds the finished public race has been showing its results. */
  private finishedFor = 0;
  /** Host: the Havana lobby is up (no game running yet). */
  private lobbyOn = false;
  /** Host: Play online found nobody, so his room is open and his own game goes on till the first guest comes (`letIn`); `weak`: that guest finds the smaller field. */
  private waits: { weak: boolean } | null = null;
  /** Host: players the Go switch needs (`setMinPlayers`), the game it starts (`hostRoom`, and in a private room `setLobbyKind`; a public room's is its kind) and a campaign's courses in play order (`setPlaylist`). */
  private minPlayers = DEFAULT_MIN_PLAYERS;
  private lobbyKind: GameKind = "race";
  private playlist: string[] = [];
  /** Host: whether a campaign moves on by itself `BETWEEN_ROUNDS_S` after a round ended (`setAutoNext`); the host's own Next always moves it at once. */
  private autoNext = true;
  /** A closed tab never runs the engine's dispose: leave the room so the relay drops us at once. */
  private readonly onPageHide = (): void => this.leave();
  /** A hidden tab draws no frames: a guest idles its car, a host tells its guests it is paused. */
  private readonly onVisibility = (): void => this.setHidden(document.hidden);

  constructor(game: NetGame, opts: NetPlayOptions = {}) {
    super(game, opts.now ?? (() => performance.now()));
    this.connect = opts.connect ?? connectDefault;
    // Executor form: the tsconfig lib predates `Promise.withResolvers`.
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.random = opts.random ?? Math.random;
  }

  /** Whether he plays with others, or could be: false in no room, and while he only waits for the first guest and does as he likes meanwhile. */
  get inRoom(): boolean {
    return this.role !== "off" && this.waits === null;
  }

  get client(): boolean {
    return this.role === "client";
  }

  /** Car `i`'s boost meter as netplay heard it (`meters`), null when nothing was. */
  heard(i: number): number | null {
    const m = this.meters[i];
    return m === undefined || m < 0 ? null : m;
  }

  /** Host a room: from the first moment everyone waits in the Havana lobby (`openLobby`) until `go`. */
  host(room: string, tx: NetTx = NET_TX.bc): void {
    this.start("host", room, tx);
    this.car = 0;
    this.openLobby();
  }

  join(room: string, tx: NetTx = NET_TX.bc): void {
    this.start("client", room, tx);
    this.silentFor = 0;
    this.raceSilentFor = 0;
    this.heardHost = false;
  }

  /**
   * Play online: join the best open public room of `kind`, else host one
   * (`findMatch` decides, with this device's `hostFit`), his own game going on till somebody comes (`waitForGuests`). Resolves when the search is over; `status().finding`
   * is true until it joins or hosts. `leave` cancels it. With the relay out of reach it ends and the player stays
   * where he is (`status().unreachable`). The player starts it, so the session's dead rooms are forgotten.
   * `autoNext`: his Auto next choice, for a campaign it hosts.
   */
  async publicMatch(kind: PublicKind, autoNext = true): Promise<void> {
    // The button is up until the next status poll: a second tap must not restart the search or leave the room just found.
    if (this.finding || this.role !== "off") return;
    this.dead = { rooms: [], unanswered: 0 };
    this.unreachableAt = -Infinity;
    await this.search(kind, autoNext);
  }

  /** The game of the scene the player is in; a race where the scene has none. */
  private kindInPlay(): PublicKind {
    const race = this.game.race();
    if (race === null) return this.game.derbyPhase() === null ? "race" : "derby";
    if (race.courseId === OPENWORLD_ID) return "openworld";
    return race.survival ? "survival" : "race";
  }

  /** One `findMatch` that never joins a dead room: the player's search, or the one a dead room sends its guest on. */
  protected async search(kind: PublicKind, autoNext = true): Promise<void> {
    const id = ++this.finder;
    const pressedIn = this.kindInPlay();
    const isAlone = this.role === "off";
    const pressedDuring = this.game.race()?.matchOn ?? null;
    // Out of any room, what he began since the press wins over the room: he chose something else.
    const movedOn = (): boolean => {
      if (this.role !== "off") return false;
      const match = this.game.race()?.matchOn ?? null;
      return this.kindInPlay() !== pressedIn || (match !== null && match !== pressedDuring);
    };
    // `start` leaves first, which cancels searches: the one deciding takes its token back.
    const claim = (): void => {
      this.finder = id;
      this.finding = false;
    };
    const deps: MatchDeps = {
      list: async () => {
        const rooms = await fetchRooms(kind);
        // Only for a player in no room: a guest whose host died is out of his game, and hosting is what goes on with it.
        if (rooms === null && this.role === "off" && this.finder === id) {
          this.finder++;
          this.finding = false;
          this.unreachableAt = this.now();
        }
        return rooms;
      },
      sleep: this.sleep,
      random: this.random,
      now: this.now,
      join: (room) => {
        this.publicJoin(room, kind);
        claim();
      },
      host: (weak) => {
        // Whoever's room died is out of his game already: he waits in the lobby.
        if (isAlone && kind !== "openworld") this.waitForGuests(kind, weak);
        else this.publicHost(kind, weak);
        this.setAutoNext(autoNext);
        claim();
        return this.room;
      },
      alone: () => this.slots.size === 0,
      live: () => this.finder === id && !movedOn(),
    };
    this.finding = true;
    try {
      await findMatch(kind, this.game.hostFit(), deps, this.dead.rooms);
    } finally {
      if (this.finder === id) this.finding = false;
    }
  }

  /** Join public room `room` of `kind` as a guest (the live-rooms list's Join). */
  publicJoin(room: string, kind: PublicKind): void {
    this.join(room, NET_TX.rtc);
    this.publicKind = kind;
  }

  /** Host a fresh public room: the lobby waits for `minPlayers` and counts `LOBBY_S` down, then the match starts; `weak` runs a smaller field. */
  publicHost(kind: PublicKind, weak = !this.game.hostFit()): void {
    this.host(publicRoomName(kind, Math.random().toString(36).slice(2, 8).toUpperCase()), NET_TX.rtc);
    this.publicKind = kind;
    this.setPublicLobby(kind, weak);
  }

  private setPublicLobby(kind: PublicKind, weak: boolean): void {
    this.showLobbyFor(kind);
    // The setup menu's pick; `hostRoom` sets the form's over it. An empty playlist never starts.
    if (kind === "campaign") this.setPlaylist(this.game.race()?.options.campaign ?? []);
    this.derbyField = weak ? WEAK_DERBY_FIELD : PUBLIC_DERBY_FIELD;
    // The weak device's smaller field is the room's own rules; the player's options stay as they were.
    if (weak && (kind === "race" || kind === "campaign")) this.game.race()?.command({ type: "program", options: { aiCount: WEAK_AI } });
    this.lobbyLeft = kind === "openworld" ? null : LOBBY_S;
  }

  /** Host a fresh public room nobody is in yet: it is listed, and he plays on where he is. */
  private waitForGuests(kind: PublicKind, weak: boolean): void {
    this.start("host", publicRoomName(kind, Math.random().toString(36).slice(2, 8).toUpperCase()), NET_TX.rtc);
    this.car = 0;
    this.publicKind = kind;
    this.waits = { weak };
  }

  /** The first guest is at the door: he comes into the match that runs, if it is the room's game (he watches its end, and the lobby follows it), else both go to the lobby. */
  private letIn(): void {
    const kind = this.publicKind;
    if (this.waits === null || kind === null) return;
    const { weak } = this.waits;
    const runs = this.runsGameOf(kind);
    this.waits = null;
    if (runs) {
      // What the lobby after this match needs of the room.
      this.derbyField = weak ? WEAK_DERBY_FIELD : PUBLIC_DERBY_FIELD;
      if (kind === "campaign") this.takePlaylist(this.game.race()?.options.campaign ?? []);
    } else {
      this.openLobby();
      this.setPublicLobby(kind, weak);
    }
  }

  /** Whether the match he is in now is one of `kind`. */
  private runsGameOf(kind: PublicKind): boolean {
    return this.kindInPlay() === (kind === "campaign" ? "race" : kind) && matchStage(this.game, kind) === "running";
  }

  /** Host: the Havana lobby opens (a new room, or a public match's results are over): every peer free-drives there until the game starts. */
  private openLobby(): void {
    this.lobbyOn = true;
    this.game.enterRace(false, true);
    this.syncSeats();
  }

  /** A public host's heartbeat tag for the relay's room list (`publicMeta`); "" for a guest or a private room. */
  private metaNow(): string {
    const kind = this.publicKind;
    if (this.role !== "host" || !kind) return "";
    const stage: MatchStage | null = this.lobbyOn || (this.waits !== null && !this.runsGameOf(kind)) ? "lobby" : matchStage(this.game, kind);
    return stage ? publicMeta(stage, this.metaCourse(kind)) : "";
  }

  /** What the room's list row names after its game: a race's course, a Survival run's, a campaign's number of courses, nothing for a derby. */
  private metaCourse(kind: GameKind): string {
    const race = this.game.race();
    if (kind === "race") return race?.options.trackId ?? "";
    if (kind === "survival") return race?.courseId ?? "";
    if (kind === "openworld") return OPENWORLD_ID;
    return kind === "campaign" ? String(this.playlist.length) : "";
  }

  /** Whether the Go switch works: the host is waiting in the lobby with at least `minPlayers` players (and, for a campaign, a playlist to run). */
  canGo(): boolean {
    return this.role === "host" && this.lobbyOn && this.slots.size + 1 >= this.minPlayers && this.hasGame();
  }

  /** Whether the game the room runs has what it needs to start: a campaign's playlist is not empty. */
  private hasGame(): boolean {
    return (this.publicKind ?? this.lobbyKind) !== "campaign" || this.playlist.length > 0;
  }

  /** Host: the Go switch. Starts the room's game (a race on the race options' course, a campaign over its playlist, Survival, or a derby) with everyone seated; false while `canGo` is not. */
  go(): boolean {
    if (!this.canGo()) return false;
    this.startGame();
    return true;
  }

  /** Host, lobby: how many players (host included) the Go switch waits for, 1 to `ROOM_MAX`. */
  setMinPlayers(n: number): void {
    if (this.role === "host" && this.lobbyOn) this.minPlayers = Math.min(ROOM_MAX, Math.max(1, Math.round(n) || 1));
  }

  /** Host, private lobby: the game Go starts. A public room's is the one its name says. */
  setLobbyKind(kind: GameKind): void {
    if (this.role !== "host" || !this.lobbyOn || this.publicKind) return;
    this.lobbyKind = kind;
    this.showLobbyFor(kind);
  }

  /** Host, lobby: the lobby stands on the city's course for the open world and on a Survival course for every other game. */
  private showLobbyFor(kind: GameKind): void {
    const race = this.game.race();
    if (!race) return;
    if (kind === "openworld") race.showLobby(OPENWORLD_ID);
    else if (race.courseId === OPENWORLD_ID) {
      const home = this.courseMenu().survival[0];
      if (home) race.showLobby(home.id);
    }
  }

  /** Host, lobby: the Survival course the lobby shows and Go's Survival run is on (`RaceDirector`'s `survivalCourse` pick); every guest's lobby follows. */
  setLobbyCourse(id: string): void {
    if (this.role === "host" && this.lobbyOn) this.game.race()?.command({ type: "survivalCourse", id });
  }

  /** Host, lobby: the course a single race runs on (the race options' `trackId`); the lobby stays where it is. */
  setRaceCourse(id: string): void {
    if (this.role === "host" && this.lobbyOn) this.game.race()?.command({ type: "options", options: { trackId: id } });
  }

  /** Host, lobby: the campaign's courses in play order; ids the course menu does not list and repeats drop. */
  setPlaylist(ids: readonly string[]): void {
    if (this.role === "host" && this.lobbyOn) this.takePlaylist(ids);
  }

  private takePlaylist(ids: readonly string[]): void {
    const known = new Set(this.courseMenu().courses.map((c) => c.id));
    this.playlist = ids.filter((id, i) => known.has(id) && ids.indexOf(id) === i).slice(0, MAX_PLAYLIST);
  }

  /** Host: whether a campaign moves on from its results by itself after `BETWEEN_ROUNDS_S`. */
  setAutoNext(on: boolean): void {
    if (this.role === "host") this.autoNext = on;
  }

  /** The courses a host picks from, with or without race mode on. */
  courseMenu(): CourseMenu {
    return this.game.courseMenu();
  }

  /**
   * The one way to host, for every game: a public room (listed on the relay, `code` null) or a private one (unlisted, joined by `code`, the
   * room's password) in the Havana lobby, with the game, its course or playlist, the players Go waits for and the campaign's auto-advance set.
   */
  hostRoom(o: HostRoom): void {
    if (o.code === null) this.publicHost(o.kind);
    else {
      this.host(o.code, o.tx);
      this.lobbyKind = o.kind;
      this.showLobbyFor(o.kind);
    }
    this.setMinPlayers(o.minPlayers);
    this.setAutoNext(o.autoNext);
    this.setPlaylist(o.playlist);
    if (o.kind === "race") this.setRaceCourse(o.course);
    else if (o.kind === "survival") this.setLobbyCourse(o.course);
  }

  /** The course the lobby's start gate names: the one a race or a Survival run goes to ("" for the other games). */
  private gateCourse(): string {
    const race = this.game.race();
    const kind = this.publicKind ?? this.lobbyKind;
    if (kind === "race") return race?.options.trackId ?? "";
    if (kind === "openworld") return OPENWORLD_ID;
    return kind === "survival" ? (race?.courseId ?? "") : "";
  }

  /** Host, lobby: every car back at its spawn and repaired, every prop and piece of debris back (replicated to the guests through `clearGen`); in the open world the players' cars and the props whose spots are clear (by `MSG.props`). */
  resetScene(): void {
    if (this.role === "host" && this.lobbyOn) this.game.resetLobbyScene();
  }

  /** The lobby ends: every peer is seated and the game starts. */
  private startGame(): void {
    const kind = this.publicKind ?? this.lobbyKind;
    // The city has no start: everyone already drives in it, so the lobby stays open on its course.
    if (kind === "openworld") {
      this.lobbyLeft = null;
      this.showLobbyFor(kind);
      return;
    }
    this.lobbyOn = false;
    this.lobbyLeft = null;
    this.finishedFor = 0;
    this.syncSeats();
    if (kind === "race") this.game.startRace();
    else if (kind === "campaign") {
      const race = this.game.race();
      race?.command({ type: "options", options: { campaign: this.playlist } });
      race?.command({ type: "campaign" });
    } else if (kind === "survival") this.game.enterRace(true);
    else this.game.startDerby(this.derbyField);
  }

  /** The lobby's start gate as the panel shows it (null outside the lobby): a client's is the host's, as its last race message said. */
  private currentGate(): (LobbyGate & { players: number }) | null {
    if (this.role === "host") return this.lobbyOn ? { min: this.minPlayers, kind: this.publicKind ?? this.lobbyKind, course: this.gateCourse(), playlist: this.playlist, players: this.slots.size + 1 } : null;
    return this.heardGate && { ...this.heardGate, players: (this.transport?.peers().length ?? 0) + 1 };
  }

  /** The course the director shows and the Survival courses to pick from, as the lobby panel reads them. */
  private currentSurvivalCourse(): NetStatus["survivalCourse"] {
    return { id: this.game.race()?.courseId ?? "", courses: this.courseMenu().survival };
  }

  /** The player leaves, or the page closes: the session is over, so its dead rooms are forgotten. */
  leave(): void {
    this.dead = { rooms: [], unanswered: 0 };
    this.close();
  }

  private close(): void {
    this.finder++;
    this.finding = false;
    if (typeof window !== "undefined") window.removeEventListener("pagehide", this.onPageHide);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.role === "client" && this.game.race()) this.game.exitRace(true);
    if (this.role === "client" && this.derbySilentFor !== null) this.game.applyDerby(null, this.car);
    if (this.role === "host") {
      // Back to a solo game: no seat stays a network peer's, and no peer's last input keeps driving.
      const race = this.game.race();
      for (const car of this.slots.values()) race?.setRemoteInput(car, this.idle);
      race?.command({ type: "program", options: null });
      this.game.setSeats(new Map());
      if (this.lobbyOn) this.game.exitRace(true);
    }
    this.setHidden(false);
    this.derbySilentFor = null;
    this.voice.unbind();
    this.rosterDirty = false;
    this.transport?.close();
    this.transport = null;
    this.role = "off";
    this.car = -1;
    this.slots.clear();
    this.actsIn.clear();
    this.seatsOut.reset();
    this.propsOut.reset();
    this.meters.fill(-1);
    this.vetted.clear();
    this.looks.clear();
    this.game.dropLooks();
    this.names.clear();
    this.heardAt.clear();
    this.hasInput.length = 0;
    this.lastWreckLen.length = 0;
    this.forgetHost();
    this.hostLost = false;
    this.refused = false;
    this.helloAcc = HELLO_EVERY;
    this.snapHz = 0;
    this.bytesPerSec = 0;
    this.lobbyLeft = null;
    this.finishedFor = 0;
    this.lobbyOn = false;
    this.waits = null;
    this.minPlayers = DEFAULT_MIN_PLAYERS;
    this.lobbyKind = "race";
    this.playlist = [];
    this.autoNext = true;
    this.crowdLogSent = 0;
    this.crowdNewestSent = 0;
    this.nextLeft = null;
    this.heardGate = null;
  }

  /**
   * The tab was hidden or shown (`visibilitychange`). A hidden tab draws no frames: a guest sends an
   * idle input at once so its car doesn't hold its last throttle; a host sends a heartbeat every
   * `HOLD_EVERY_MS` so its guests wait instead of giving it up.
   */
  setHidden(hidden: boolean): void {
    clearInterval(this.holdTimer);
    this.holdTimer = undefined;
    const t = this.transport;
    if (!hidden || !t) return;
    if (this.role === "host") {
      const hold = new Uint8Array([MSG.hold]);
      t.send(hold);
      this.holdTimer = setInterval(() => this.transport?.send(hold), HOLD_EVERY_MS);
    } else if (this.car >= 0 && this.hostId !== null) {
      this.w.off = 0;
      writeInput(this.w, this.idle);
      t.send(this.w.done(), this.hostId);
    }
  }

  /** This machine's car in the room: its player's identity. A field read, for callers that ask every frame (`status()` builds its answer anew). */
  get ownCar(): number {
    return this.car;
  }

  status(): NetStatus {
    const client = this.role === "client";
    return {
      role: this.role,
      room: this.room,
      tx: this.tx,
      selfId: this.transport?.selfId ?? "",
      car: this.car,
      lobby: this.lobbyLeft == null ? null : Math.max(0, Math.ceil(this.lobbyLeft)),
      nextIn: this.nextLeft == null ? null : Math.max(0, Math.ceil(this.nextLeft)),
      autoNext: this.role === "host" && (this.publicKind ?? this.lobbyKind) === "campaign" ? this.autoNext : null,
      gate: this.currentGate(),
      survivalCourse: this.currentSurvivalCourse(),
      peers: this.transport?.peers() ?? [],
      snapHz: this.snapHz,
      bytesPerSec: this.bytesPerSec,
      public: this.publicKind,
      finding: this.finding,
      waits: this.waits !== null,
      problem: !client ? null : this.refused ? "version" : this.missesHost() ? "host-lost" : this.hostHeld ? "host-paused" : this.noHost() ? "no-host" : null,
      relayError: this.transport?.error ?? null,
      cityKept: this.role === "off" && this.now() - this.cityKeptAt < ROOM_NOTICE_MS,
      unreachable: this.role === "off" && this.now() - this.unreachableAt < ROOM_NOTICE_MS,
    };
  }

  /** Host, each fixed step after the local seat: every remote peer's car takes its latest input (race mode drives them itself). */
  drive(cars: DeformableCar[], dt: number, driven: number): void {
    for (const car of this.slots.values()) if (car < cars.length && this.drives(car, driven)) applyDrive(cars[car]!, this.inputs[car]!, dt);
  }

  /** Host: a peer's input drives car `i` this step (not in a race, not the local seat's car, its input heard and its car drivable). Only a car a peer's slot holds ever has input heard. */
  drives(i: number, driven: number): boolean {
    return this.role === "host" && !this.game.race() && i !== driven && this.hasInput[i] === true && this.game.remoteDrivable(i);
  }

  /** Host: a network peer drives car `i` (its car comes back after it vaporizes, like the host's own). */
  remoteCar(i: number): boolean {
    if (this.role !== "host") return false;
    for (const car of this.slots.values()) if (car === i) return true;
    return false;
  }

  /** Once per rendered frame, after physics (host) or instead of it (client). */
  frame(wallDt: number): void {
    if (!this.transport) return;
    this.statAcc += wallDt;
    if (this.statAcc >= 1) {
      this.snapHz = this.statSnaps / this.statAcc;
      this.bytesPerSec = this.statBytes / this.statAcc;
      this.statAcc = 0;
      this.statSnaps = 0;
      this.statBytes = 0;
    }
    if (this.role === "host") this.hostFrame(wallDt, this.transport);
    else this.clientFrame(wallDt, this.transport);
    this.voice.update(wallDt);
  }

  private start(role: NetRole, room: string, tx: NetTx): void {
    this.close();
    const id = crypto.randomUUID().slice(0, 8);
    this.transport = this.connect(tx, room, id, role === "host" ? "host" : "client", () => this.metaNow());
    this.transport.onMessage = (from, data) => this.receive(from, data);
    if (this.transport instanceof RtcTransport) this.voice.bind(this.transport);
    this.role = role;
    this.room = room;
    this.tx = tx;
    this.publicKind = null;
    if (typeof window !== "undefined") window.addEventListener("pagehide", this.onPageHide);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
  }

  private receive(from: string, data: Uint8Array): void {
    this.r.reset(data);
    try {
      if (this.role === "host") this.hostReceive(from, data);
      else this.clientReceive(from, data);
    } catch (e) {
      // A truncated or malformed message: drop it (a decoder reads past its end or meets a value no host sends).
      if (!(e instanceof RangeError)) throw e;
    }
  }

  /** Netplay host: every peer's car is a `remote` seat from the next race or derby match on, under its name ("Player N" without one). */
  private syncSeats(): void {
    this.game.setSeats(new Map([...this.slots].map(([peer, car]) => [car, this.names.get(peer) || `Player ${car}`])));
  }

  // ── host ──────────────────────────────────────────────────────────────────

  private hostReceive(from: string, data: Uint8Array): void {
    const type = data[0];
    if (type === MSG.hello) {
      if (data[1] !== NET_VERSION) {
        this.sendAssign(from, REFUSED);
        return;
      }
      // Untrusted: shown on every peer's standings. An older layout without it gets the default name.
      this.r.off = 2;
      this.names.set(from, data.length > 2 ? cleanName(this.r.str()) : "");
      this.vetted.add(from);
      this.heardAt.set(from, this.now());
      this.letIn();
      this.sendAssign(from, this.assign(from));
      this.syncSeats();
    } else if (type === MSG.input) {
      let car = this.slots.get(from);
      if (car === undefined) {
        // Its car lapsed while the link was down, but the peer never noticed (it still hears us): seat it again now.
        if (!this.vetted.has(from)) return;
        car = this.assign(from);
        this.sendAssign(from, car);
      }
      const now = this.now();
      this.heardAt.set(from, now);
      const input = (this.inputs[car] ??= idleDrive());
      const ask = readInput(this.r, input, this.inMeter);
      this.meters[car] = this.inMeter[0]!;
      this.hasInput[car] = true;
      this.inputAt[car] = now;
      const race = this.game.race();
      if (this.lobbyOn && (ask & INPUT_RESET) !== 0) this.game.resetLobbyCar(car);
      if (race) {
        race.setRemoteInput(car, input);
        if ((ask & INPUT_RESPAWN) !== 0) race.requestRespawn(car);
        if ((ask & INPUT_HOLD) !== 0) race.holdReset(car);
      }
    } else if (type === MSG.look) {
      this.takeGuestLook(from, data);
    } else if (type === MSG.foot) {
      const car = this.slots.get(from);
      const link = this.game.crowdLink();
      if (car !== undefined && link !== null) this.bodyWire.takeFoot(data, this.r, link, car);
    } else if (type === MSG.city) {
      if (this.slots.has(from)) this.cityWire.asked(from);
    } else if (type === MSG.act) {
      const car = this.slots.get(from);
      this.actFrom = from;
      if (car !== undefined) this.actsIn.take(from, car, data, this.carriesOutAct);
    }
  }

  /** The peer's car: the one it has, else the lowest free one (Fleet grows the field to fit it). */
  private assign(peer: string): number {
    // One who has given this host up and is back has dropped the props he was told of meanwhile.
    this.propsOut.joined(this.now() / 1000);
    let car = this.slots.get(peer);
    if (car === undefined) {
      car = 1;
      for (const used = new Set(this.slots.values()); used.has(car); ) car++;
      this.slots.set(peer, car);
      this.hasInput[car] = false;
      // The lobby grows the field for a new peer at once, and puts its car on a spawn; a race or derby seats a new peer at its next start; so does Fleet.
      if (this.lobbyOn) {
        if (car >= this.game.cars().length) this.game.setCarCount(car + 1);
        this.game.resetLobbyCar(car);
      } else if (car >= this.game.cars().length && !this.game.race() && !this.game.derbyPhase()) this.game.setCarCount(car + 1);
      this.syncSeats();
      this.rosterDirty = true;
      this.keyframeDue = true;
    }
    return car;
  }

  private sendAssign(peer: string, car: number): void {
    this.w.off = 0;
    this.w.u8(MSG.assign);
    this.w.u8(car);
    this.w.u8(NET_VERSION);
    this.transport!.send(this.w.done(), peer);
  }

  /** Host: who drives which car goes to this host's own voice and, reliably, to every guest (`MSG.roster`): at once when a seat changes, and with every keyframe, since a guest's reliable channel can open after its seat is assigned. */
  private publishRoster(t: NetTransport): void {
    this.rosterDirty = false;
    const entries = [{ peer: t.selfId, car: 0, name: shownName(this.game.playerName(), "Host") }];
    for (const [peer, car] of this.slots) entries.push({ peer, car, name: shownName(this.names.get(peer) ?? "", `Player ${car}`) });
    this.voice.setRoster(entries);
    t.send(packRoster(entries), undefined, true);
  }

  /** Host: who sits where goes to every guest, reliably, when it changed and with every roster message (a guest's reliable channel can open after it is seated). */
  private publishSeats(t: NetTransport, force: boolean): void {
    const table = this.game.seatTable();
    const data = table === null ? null : this.seatsOut.due(table, force);
    if (data !== null) t.send(data, undefined, true);
  }

  /** Host: the course's props go to every guest, reliably, when one was knocked, leaned or stood up (not while a reel plays: they are the reel's). */
  private publishProps(t: NetTransport, race: NetRace | null, keyframe: boolean): void {
    const now = this.now() / 1000;
    if (race === null || this.game.reelPlaying() || !this.propsOut.due(race.propsSerial, now, keyframe)) return;
    writeProps(this.w, race, now);
    t.send(this.w.done(), undefined, true);
    this.statBytes += this.w.off;
  }

  /** Host: a guest's get-in or get-out is answered, to him alone: the seat table as it now stands, whether `act` was carried out (`notice` 0) or why not, and its number, so he takes no answer for another's. */
  private answerAct(peer: string, act: Act, notice: number): void {
    const table = this.game.seatTable();
    if (table === null || (act.kind !== ACT.getIn && act.kind !== ACT.getOut)) return;
    this.transport?.send(packSeats(table, notice === SEATS_NOTICE.none ? SEATS_NOTICE.granted : notice, act.seq), peer, true);
  }

  /** A peer's input older than `INPUT_STALE_MS` (a stalled link, a hidden tab) turns idle: its car coasts instead of holding the last throttle. */
  private expireInputs(race: NetRace | null): void {
    const now = this.now();
    for (const car of this.slots.values()) {
      if (!this.hasInput[car] || now - this.inputAt[car]! <= INPUT_STALE_MS) continue;
      Object.assign(this.inputs[car]!, this.idle);
      race?.setRemoteInput(car, this.inputs[car]!);
    }
  }

  private hostFrame(wallDt: number, t: NetTransport): void {
    const race = this.game.race();
    this.runRoom(wallDt);
    this.expireInputs(race);
    this.sendAcc += wallDt;
    if (this.sendAcc < 1 / SEND_HZ) return;
    this.sendAcc = Math.min(this.sendAcc - 1 / SEND_HZ, 1 / SEND_HZ);
    const peers = t.peers();
    const now = this.now();
    let left = false;
    for (const [id, car] of this.slots) {
      // A connection blip drops a peer off the transport for a moment: its car waits `SLOT_GRACE_MS` for it.
      if (peers.some((p) => p.id === id) || now - (this.heardAt.get(id) ?? 0) < SLOT_GRACE_MS) continue;
      this.slots.delete(id);
      this.looks.delete(car);
      this.game.wearLook(car, null);
      this.names.delete(id);
      this.heardAt.delete(id);
      this.hasInput[car] = false;
      this.meters[car] = -1;
      race?.setRemoteInput(car, this.idle);
      left = true;
    }
    if (left) this.syncSeats();
    const roster = left || this.rosterDirty || this.seq % KEYFRAME_EVERY === 0;
    if (roster) this.publishRoster(t);
    this.publishSeats(t, roster);
    this.publishProps(t, race, roster);
    const cars = this.game.cars();
    if (cars.length === 0) return;
    const L = this.layoutOf(cars[0]!);
    const s = this.out;
    s.seq = ++this.seq;
    s.time = this.now() / 1000;
    s.keyframe = this.keyframeDue || this.seq % KEYFRAME_EVERY === 0;
    s.clearGen = this.game.clearGen();
    this.keyframeDue = false;
    s.count = cars.length;
    s.realism = HANDLING.realism;
    s.weather = this.game.weather();
    s.phase = PHASES.indexOf(this.game.phase());
    s.timeScale = this.game.timeScale();
    ensureFrames(s, cars.length, L);
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i]!;
      const f = s.cars[i]!;
      readCarPose(car, f);
      f.meter = this.game.meterOf(i) ?? -1;
      f.empty = this.game.carEmpty(i);
      f.paint = this.game.carPaint(i);
      // A falling fake or a vaporized car shows no wreck: its mesh is frozen (falling) or hidden.
      if (!f.marked || car.falling || car.vaporized) {
        this.lastWreckLen[i] = 0;
        continue;
      }
      car.deform.readNetState(f.deform);
      car.readPartNetState(f.parts);
      const sc = this.scratch;
      sc.off = 0;
      writeWreck(sc, f, L);
      const prev = (this.lastWreck[i] ??= new Uint8Array(sc.bytes.length));
      let same = this.lastWreckLen[i] === sc.off;
      for (let k = 0; same && k < sc.off; k++) same = prev[k] === sc.bytes[k];
      if (!same) {
        prev.set(sc.done());
        this.lastWreckLen[i] = sc.off;
        this.wreckChangedAt[i] = this.seq;
      }
      f.wreck = s.keyframe || this.seq - this.wreckChangedAt[i]! < REDUNDANT;
    }
    this.w.off = 0;
    writeSnapshot(this.w, s, L);
    for (let i = 0; i < cars.length; i++) writeDrive(this.w, cars[i]!);
    t.send(this.w.done());
    this.statSnaps++;
    this.statBytes += this.w.off;
    if (race && (s.keyframe || this.seq % RACE_EVERY === 0)) this.sendRace(race, t, s.keyframe);
    const crowd = this.game.crowdLink();
    if (crowd) {
      this.sendCrowd(crowd, t, s.keyframe);
      this.cityWire.answer(crowd, t, this.now());
      this.statBytes += this.bodyWire.send(crowd, t, this.w, this.seq);
    }
    const derby = s.keyframe || this.seq % RACE_EVERY === 0 ? this.game.derbyState() : null;
    if (derby) {
      derby.lobby = this.lobbyLeft;
      this.scratch.off = 0;
      writeDerby(this.scratch, derby);
      t.send(this.scratch.done());
      this.statBytes += this.scratch.off;
    }
  }

  /**
   * The host's room cycle. A public match: the lobby waits for `minPlayers` players, then counts down (`LOBBY_S`, sooner once the room is
   * full) and starts the match with every peer seated and the AI in the empty slots; the Go switch starts it early. A private room's lobby
   * waits for Go. A finished game of either shows its result for `RESULTS_HOLD` s, then everyone is back in the lobby. A campaign runs
   * its rounds in between (`runCampaign`) and is over when its last standings are left.
   */
  private runRoom(wallDt: number): void {
    if (this.waits !== null) return;
    const kind = this.publicKind;
    if (this.lobbyOn) {
      if (!kind || kind === "openworld") return;
      // A room short of players (or a campaign with no courses) holds its countdown at the full `LOBBY_S`.
      this.lobbyLeft = this.slots.size + 1 < this.minPlayers || !this.hasGame() ? LOBBY_S : (this.lobbyLeft ?? LOBBY_S) - wallDt;
      if (this.lobbyLeft <= 0 || this.slots.size >= ROOM_MAX - 1) this.startGame();
      return;
    }
    if ((kind ?? this.lobbyKind) === "campaign") {
      this.runCampaign(wallDt);
      return;
    }
    if (matchStage(this.game, kind ?? (this.lobbyKind === "derby" ? "derby" : "race")) !== "over") {
      this.lobbyLeft = null;
      this.finishedFor = 0;
      return;
    }
    this.finishedFor += wallDt;
    if (this.finishedFor < RESULTS_HOLD) return;
    this.finishedFor = 0;
    this.lobbyLeft = kind ? LOBBY_S : null;
    this.openLobby();
  }

  /**
   * A campaign between and after its rounds. A round that has ended shows its results, the highlight reel and the standings for
   * `BETWEEN_ROUNDS_S` in all (`nextLeft` counts it down to every peer) and then the director moves on, unless the host switched auto-advance
   * off: it then waits for the host's Next. The room is back in the lobby once the campaign's last standings are left.
   */
  private runCampaign(wallDt: number): void {
    const race = this.game.race();
    this.nextLeft = null;
    if (!race) return;
    if (race.phase === null) {
      this.finishedFor = 0;
      this.lobbyLeft = this.publicKind ? LOBBY_S : null;
      this.openLobby();
      return;
    }
    if (race.phase !== "finished") {
      this.finishedFor = 0;
      return;
    }
    // Off, the room waits for the host's Next, and switching it on again gives a fresh minute.
    if (!this.autoNext) {
      this.finishedFor = 0;
      return;
    }
    this.finishedFor += wallDt;
    this.nextLeft = Math.max(0, Math.ceil(BETWEEN_ROUNDS_S - this.finishedFor));
    if (this.finishedFor < BETWEEN_ROUNDS_S) return;
    this.finishedFor = 0;
    race.advance();
  }

  /** The rules state (or, in the lobby, the course, countdown and start gate) to every client: on a keyframe, and between them only when it differs from the last one sent (`raceKey`). */
  private sendRace(race: NetRace, t: NetTransport, keyframe: boolean): void {
    const gate = this.currentGate();
    const state = { lobby: this.lobbyLeft == null ? null : Math.ceil(this.lobbyLeft), trackId: race.courseId, look: race.look, gate: gate && { min: gate.min, kind: gate.kind, course: gate.course, playlist: gate.playlist }, next: this.nextLeft, snap: race.snapshot() };
    const key = raceKey(state);
    if (!keyframe && key === this.raceSent) return;
    this.raceSent = key;
    const msg = writeRace(state);
    t.send(msg);
    this.statBytes += msg.length;
  }

  /** Host: the open world's crowd clock and event log to every guest, reliably, with every keyframe and at once when the log grew. */
  private sendCrowd(link: CrowdLink, t: NetTransport, keyframe: boolean): void {
    const log = link.eventLog();
    const newest = log.at(-1) ?? 0;
    if (!keyframe && log.length === this.crowdLogSent && newest === this.crowdNewestSent) return;
    this.crowdLogSent = log.length;
    this.crowdNewestSent = newest;
    const msg = packCrowd(link.seed, this.now() / 1000, link.crowdTime(), log);
    t.send(msg, undefined, true);
    this.statBytes += msg.length;
  }

  /** Host: one message to every peer on the reliable channel (a `messageParts` frame of the end-of-race highlight reel, an ejection). */
  sendReliable(msg: Uint8Array<ArrayBuffer>): void {
    if (this.role !== "host" || !this.transport) return;
    this.transport.send(msg, undefined, true);
    this.statBytes += msg.length;
  }

  /** Host: a driver was thrown out (`EjectionWatch`): every peer launches his dummy from this event, on the reliable channel. */
  sendEject(e: Ejection): void {
    this.sendReliable(packEject(e, this.now() / 1000));
  }

  /**
   * Host: guest `from`'s look (`MSG.look`) for its seat: worn here and relayed to every guest. Its first one is also when the
   * guest follows this host (it sends it after taking its seat), so it then gets the host's own look and every other player's.
   */
  private takeGuestLook(from: string, data: Uint8Array): void {
    const car = this.slots.get(from);
    const heard = readLook(data);
    if (car === undefined || !heard) return;
    const first = !this.looks.has(car);
    this.game.wearLook(car, heard.look);
    const relayed = data.slice();
    relayed[1] = car;
    this.looks.set(car, relayed);
    this.transport!.send(relayed, undefined, true);
    if (!first) return;
    this.transport!.send(packLook(0, this.game.playerLook()), from, true);
    for (const [other, look] of this.looks) if (other !== car) this.transport!.send(look, from, true);
  }
}
