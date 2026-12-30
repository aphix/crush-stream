import type { DeformableCar } from "../vehicle/car.ts";
import { idleDrive } from "../vehicle/car-drive.ts";
import { CAR_STYLE_IDS } from "../vehicle/car-variants.ts";
import { HANDLING, VEHICLE_CLASS_IDS } from "../vehicle/vehicle-classes.ts";
import { EjectQueue } from "./eject-queue.ts";
import { PropsQueue } from "./props-link.ts";
import {
  makeSnapshot,
  MAX_NET_CARS,
  MSG,
  NET_VERSION,
  INPUT_HOLD,
  INPUT_RESPAWN,
  INPUT_RESET,
  Reader,
  readRace,
  readSnapshot,
  writeInput,
  Writer,
  readDerby,
  type NetLayout,
  type Snapshot,
  type DerbyNetState,
  type LobbyGate,
} from "./codec.ts";
import { PHASES, type NetGame, type PublicKind } from "./net-ports.ts";
import { drawSnapshots } from "./net-view.ts";
import { DRIVE_BYTES, readDrive } from "./drive-wire.ts";
import { packLook, readLook } from "./look-codec.ts";
import type { NetTransport } from "./transport.ts";
import { playHostReel } from "./reel-codec.ts";
import { MessageParts } from "./message-parts.ts";
import { carLayout } from "./car-pose.ts";
import { readRoster } from "./roster-codec.ts";
import { readCrowd } from "./crowd-codec.ts";
import { BodyWire } from "./body-wire.ts";
import { CityWire } from "./city-wire.ts";
import type { Named } from "./act-codec.ts";
import { ActOutbox } from "./act-link.ts";
import { answeredAct, readSeats, SEATS_NOTICE } from "./seats-codec.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-course.ts";
import { Voice } from "./voice.ts";
import { CITY_STALE_MS, HELLO_EVERY, HOST_BACK_MS, HOST_LOST_MS, HOST_MISSED_MS, HOST_QUIET_MS, HOST_WAIT_MS, INTERP_DELAY, MAX_DEAD_ROOMS, RACE_GONE_MS, REFUSED, RING, SEND_HZ, SLOT_GRACE_MS } from "./net-constants.ts";

/**
 * The client half of `NetPlay` and the state both halves share: a client draws every car from the host's
 * snapshots (poses interpolated, deform and parts applied as the host last skinned them) and sends its
 * seat's shaped `DriveInput` back. `NetPlay` adds the host and the room around it.
 */
export abstract class NetPlayClient {
  protected readonly game: NetGame;
  /** Opt-in proximity voice over this room's WebRTC mesh. */
  readonly voice: Voice;
  protected transport: NetTransport | null = null;
  protected readonly now: () => number;
  /** The room this peer is in and the link it runs over; meaningful while `role` is not "off" (the page's `#` shows them). */
  room = "";
  protected publicKind: PublicKind | null = null;
  /** Whether the public search still looks. */
  protected finding = false;
  /** Public rooms this session gave up on (no search joins them again) and how many in a row never answered; `leave` and `publicMatch` forget both. */
  protected dead: { rooms: string[]; unanswered: number } = { rooms: [], unanswered: 0 };
  protected car = -1;
  protected layout: NetLayout | null = null;
  protected readonly w = new Writer();
  private readonly actsOut = new ActOutbox();
  /** The number of the act the last `sendAct` sent, which the host's answer to a get-in or get-out names; -1 when it sent none. */
  lastAct = -1;
  protected readonly r = new Reader();
  protected sendAcc = 0;
  protected statSnaps = 0;
  protected statBytes = 0;
  /** Per car: its boost meter as netplay heard it (host: a peer's own, from its input; client: the host's, from the newest snapshot); -1 none. */
  protected readonly meters = new Float64Array(MAX_NET_CARS).fill(-1);
  protected readonly idle = idleDrive();
  /** Seconds left in the public-race lobby (host counts down, clients mirror it); null outside one. */
  protected lobbyLeft: number | null = null;
  /** Seconds before the host moves a campaign on from its results (host counts down, clients mirror it); null when it waits for the host's Next or no round just ended. */
  protected nextLeft: number | null = null;

  protected readonly ring: Snapshot[] = [];
  /** Receive order of each ring slot (0 = empty). */
  protected readonly ringOrder = new Array<number>(RING).fill(0);
  /** Per ring slot: how its cars are driven (`drive-wire.ts`). */
  private readonly ringDrives = Array.from({ length: RING }, () => new Uint8Array(MAX_NET_CARS * DRIVE_BYTES));
  private order = 0;
  private lastSeq = -1;
  private readonly ejects = new EjectQueue();
  /** The host's props waiting for their draw time (`MSG.props`). */
  private readonly propsIn = new PropsQueue();
  /** The open world's frames of people (`MSG.bodies`): the host's sent through it, a guest's heard through it. */
  protected readonly bodyWire = new BodyWire();
  protected readonly cityWire = new CityWire();
  private readonly reelIn = new MessageParts();
  private isReelUnpacking = false;
  /** Smallest seen (local clock − host clock), s: the host time "now" is local − offset. */
  private offset = Infinity;
  /** Per car: receive order of the wreck section last applied. */
  private readonly applied: number[] = [];
  /** `clearGen` of the snapshot drawn last (-1: none since joining this host); a change clears this scene (`drawSnapshots`). */
  private drawnGen = -1;
  protected helloAcc = HELLO_EVERY;
  /** Frame time (s, `wallDt` summed, each capped by the engine) since joining or the host's last message. */
  protected silentFor = 0;
  /** `now()` when the host was gone and the city became this player's alone. */
  protected cityKeptAt = -Infinity;
  /** Whether this peer has heard any host since it joined. */
  protected heardHost = false;
  /** The host this client follows: the sender of the first assign; every host message from anyone else is dropped. */
  protected hostId: string | null = null;
  /** The host it followed last, whom it may be waiting for (`awaitsHost`). */
  private lastHost = "";
  /** `now()` of the followed host's last message, and whether that was a hidden tab's heartbeat. */
  private hostAt = 0;
  protected hostHeld = false;
  /** The followed host went silent: this client is asking for a car again. */
  protected hostLost = false;
  /** The host refused this build; no more hellos. */
  protected refused = false;
  /** R was tapped or held (`INPUT_RESPAWN`, `INPUT_HOLD`); rides on the next input packet. */
  private resetWanted = 0;
  /** The host's lobby gate as its last race message said; null while a game runs. */
  protected heardGate: LobbyGate | null = null;
  /**
   * Frame time (s) since the host's last race message, counted only while this client could hear
   * (frames ran, the host not merely paused), so a hidden tab or a throttled host never ends the race.
   */
  protected raceSilentFor = 0;
  /** The same for the host's derby messages; null: not in derby mode. */
  protected derbySilentFor: number | null = null;

  constructor(game: NetGame, now: () => number) {
    this.game = game;
    this.now = now;
    this.voice = new Voice({
      selfId: () => this.transport?.selfId ?? "",
      localCar: () => this.car,
      carPosition: (car) => this.game.cars()[car]?.group.position ?? null,
    });
  }

  /** Implemented by `NetPlay`: a client whose public room died searches for another, or hosts one. */
  protected abstract search(kind: PublicKind): Promise<void>;
  abstract publicHost(kind: PublicKind, weak?: boolean): void;
  abstract leave(): void;

  protected layoutOf(car: DeformableCar): NetLayout {
    this.layout ??= carLayout(car);
    return this.layout;
  }

  /** Client: ask the host to put this peer's car back on the track (race R / D-pad down), or at a lobby spawn. */
  requestRespawn(): void {
    this.resetWanted |= this.heardGate ? INPUT_RESET : INPUT_RESPAWN;
  }

  /** Client: ask the host to put this peer's car back on the track now with its damage kept (race R held); in the lobby the same as a tap. */
  requestHoldReset(): void {
    this.resetWanted |= this.heardGate ? INPUT_RESET : INPUT_HOLD;
  }

  /** Client: tell the host what this player did on foot (`MSG.act`, reliable); the host decides what it does. `name`: what a shot's or hook fire's own ray first met on this machine. Nothing is sent before a host has seated this peer, or for a value that is not finite or out of range. */
  sendAct(kind: number, arg: number, eye: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, name: Named | null = null): void {
    this.lastAct = -1;
    if (this.hostId === null || this.car < 0) return;
    const data = this.actsOut.pack(kind, arg, eye, dir, name);
    if (data === null) return;
    this.lastAct = this.actsOut.last;
    this.transport?.send(data, this.hostId, true);
  }

  /** Joined a private room and heard no host in `HOST_WAIT_MS` of frames: a closed room, or a link to nobody. */
  protected noHost(): boolean {
    return !this.heardHost && !this.publicKind && this.silentFor * 1000 > HOST_WAIT_MS;
  }

  /** Whether the player is to be told that there is no word from the host, who has not said that his tab is hidden. */
  protected missesHost(): boolean {
    return this.hostLost || (this.hostId !== null && !this.hostHeld && this.now() - this.hostAt > HOST_MISSED_MS);
  }

  /** Whether a guest in the host's city stays in the room though he hears nothing: as long as the host keeps his seat, unless the host has left the room himself. */
  private awaitsHost(t: NetTransport): boolean {
    return this.heardHost && this.now() - this.hostAt < SLOT_GRACE_MS && this.game.crowdLink() !== null && t.isListed(this.lastHost);
  }

  protected clientReceive(from: string, data: Uint8Array): void {
    const type = data[0];
    if (type === MSG.assign) {
      this.takeAssign(from, data);
      return;
    }
    // Only the host this client follows speaks for the room.
    if (from !== this.hostId) return;
    this.hearHost();
    this.hostHeld = type === MSG.hold;
    if (type === MSG.snapshot) this.takeSnapshot(data);
    else if (type === MSG.race) this.takeRace(data);
    else if (type === MSG.derby) this.takeDerby();
    else if (type === MSG.reelPart) void this.takeReel(data);
    else if (type === MSG.eject) this.ejects.take(this.r);
    else if (type === MSG.props) this.propsIn.take(this.r);
    else if (type === MSG.look) {
      const heard = readLook(data);
      if (heard && heard.car !== this.car) this.game.wearLook(heard.car, heard.look);
    } else if (type === MSG.roster) {
      const entries = readRoster(data);
      if (entries) this.voice.setRoster(entries);
    } else if (type === MSG.crowd) {
      const heard = readCrowd(data);
      const link = this.game.crowdLink();
      if (heard && link) {
        link.hear(heard.seed, heard.hostTime, heard.crowdTime, heard.events);
        // Here, not once a frame: the frame after this one would start a crowd from the events alone. The reliable channel is open, as this message came over it.
        if (this.transport !== null) this.cityWire.ask(link, this.transport, from);
      }
    } else if (type === MSG.city) {
      const link = this.game.crowdLink();
      const t = this.transport;
      if (link !== null) void this.cityWire.take(data, link, () => this.transport === t && this.hostId === from);
    } else if (type === MSG.bodies) {
      const link = this.game.crowdLink();
      if (link !== null) this.bodyWire.take(data, this.r, link);
    } else if (type === MSG.seats) this.takeSeats(data);
  }

  /** The followed host was heard just now. After an outage its snapshots are back before its race state, which comes once a second: the mode waits for that. */
  private hearHost(): void {
    if (this.silentFor * 1000 > HOST_QUIET_MS) this.raceSilentFor = Math.min(this.raceSilentFor, (RACE_GONE_MS - HOST_BACK_MS) / 1000);
    if (this.heardHost && this.now() - this.hostAt > CITY_STALE_MS) this.game.crowdLink()?.forgetCity();
    this.hostAt = this.now();
    this.silentFor = 0;
  }

  /** The host's seat table (`MSG.seats`) over this machine's copy, and its answer to this guest's get-in or get-out when it carries one. */
  private takeSeats(data: Uint8Array): void {
    const table = this.game.seatTable();
    const notice = table === null ? -1 : readSeats(data, table);
    if (notice > SEATS_NOTICE.none) this.game.seatsHeard(notice, answeredAct(data));
  }

  /** One part of the host's highlight reel, played (`playHostReel`) once the last is in, its start moved onto this browser's clock by the snapshot offset. One at a time: a few kilobytes can claim four megabytes, and a hostile host sends as many as he likes. */
  private async takeReel(part: Uint8Array): Promise<void> {
    if (this.isReelUnpacking) return;
    const data = this.reelIn.take(part);
    const car = this.game.cars()[0];
    const t = this.transport;
    if (data === null || car === undefined || !Number.isFinite(this.offset)) return;
    this.isReelUnpacking = true;
    try {
      await playHostReel(data, this.layoutOf(car), this.offset, (reel, at) => this.game.playReel(reel, at), () => this.transport === t);
    } finally {
      this.isReelUnpacking = false;
    }
  }

  /**
   * The host's answer to a hello: this peer's car, or a refusal (another build). The first assign
   * pins its sender as the host; with a relay roster that sender must be the peer it lists as host.
   */
  private takeAssign(from: string, data: Uint8Array): void {
    if (this.hostId !== null ? from !== this.hostId : this.transport?.peers().find((p) => p.id === from)?.host === false) return;
    if (data.length < 3 || data[2] !== NET_VERSION || data[1] === REFUSED) {
      this.refused = true;
      return;
    }
    const car = data[1]!;
    this.hostId = from;
    this.lastHost = from;
    this.hearHost();
    this.heardHost = true;
    this.hostLost = false;
    // This player's look goes to the host, which shows it and hands it to everyone else: with the seat he had, too, for a host who had given that up has dropped the look with it.
    this.transport?.send(packLook(car, this.game.playerLook()), from, true);
    if (car === this.car) return;
    this.car = car;
    // Here the seat drops any other player's look it wore and wears this player's own.
    this.game.wearLook(car, null);
    if (!this.game.race() && !this.game.derbyPhase()) this.game.seat.focus(car);
    else this.game.race()?.seatLobby(car);
  }

  /** Drop the followed host and everything heard from it: the next host starts its own clock and sequence. */
  protected forgetHost(): void {
    this.hostId = null;
    this.hostHeld = false;
    this.ringOrder.fill(0);
    this.lastSeq = -1;
    this.offset = Infinity;
    this.applied.length = 0;
    this.drawnGen = -1;
    this.ejects.clear();
    this.propsIn.clear();
    this.bodyWire.forget();
    this.cityWire.forget();
  }

  /** The host's race state: race mode on, then its session (or its lobby) adopted. Never stepped here. */
  private takeRace(data: Uint8Array): void {
    const s = readRace(data);
    if (!s) return;
    this.lobbyLeft = s.lobby;
    this.heardGate = s.gate;
    this.nextLeft = s.next;
    this.raceSilentFor = 0;
    this.game.enterRace(s.snap?.survival != null, s.gate !== null);
    const race = this.game.race();
    if (!race) return;
    race.look = s.look;
    try {
      if (s.snap) race.applySnapshot(s.snap, this.car);
      else {
        race.showLobby(s.trackId);
        // A car he took exists only in the open world: on another course he is in his own.
        if (this.car >= 0) race.seatLobby(s.trackId === OPENWORLD_ID ? this.game.drivenCar() : this.car);
      }
    } catch {
      // Malformed race state from the host: keep the last good one.
    }
  }

  /** The host's derby: derby mode on, the board, clock and result shown as is. Never stepped here. */
  private takeDerby(): void {
    let state: DerbyNetState;
    try {
      state = readDerby(this.r);
    } catch {
      // Truncated or malformed: keep the last good state.
      return;
    }
    this.lobbyLeft = state.lobby;
    this.heardGate = null;
    this.derbySilentFor = 0;
    this.game.applyDerby(state, this.car);
  }

  private takeSnapshot(data: Uint8Array): void {
    const cars = this.game.cars();
    if (cars.length === 0) return;
    const seq = data[2]! | (data[3]! << 8);
    if (this.lastSeq >= 0 && ((seq - this.lastSeq) & 0xffff) >= 0x8000) return;
    if (seq === this.lastSeq) return;
    let slot = 0;
    for (let k = 1; k < RING; k++) if (this.ringOrder[k]! < this.ringOrder[slot]!) slot = k;
    const s = (this.ring[slot] ??= makeSnapshot());
    // Decode into a slot marked empty: one that fails (throws, or names a body this build lacks) leaves no half-written frame and `lastSeq` as it was.
    this.ringOrder[slot] = 0;
    readSnapshot(this.r, s, this.layoutOf(cars[0]!));
    for (let i = 0; i < s.count; i++) readDrive(this.r, this.ringDrives[slot]!, i);
    for (let i = 0; i < s.count; i++) if (s.cars[i]!.style >= CAR_STYLE_IDS.length || s.cars[i]!.cls >= VEHICLE_CLASS_IDS.length) return;
    for (let i = 0; i < s.count; i++) this.meters[i] = s.cars[i]!.meter;
    this.lastSeq = seq;
    this.ringOrder[slot] = ++this.order;
    this.offset = Math.min(this.now() / 1000 - s.time, this.offset + 0.001);
    this.statSnaps++;
    this.statBytes += data.byteLength;
  }

  protected clientFrame(wallDt: number, t: NetTransport): void {
    // The host went quiet. A hidden host still on the link only paused; otherwise it is gone (closed, lost, restarted).
    this.silentFor += wallDt;
    const quiet = this.now() - this.hostAt;
    const paused = this.hostHeld && t.peers().some((p) => p.id === this.hostId);
    if (this.publicKind && !paused && !this.finding && this.silentFor * 1000 > HOST_WAIT_MS && !this.awaitsHost(t)) {
      // A dead public room (its relay row outlives the host by up to 30 s) is no use to anyone: look for another, else host one.
      // A room that answered before and then went quiet (its host left) is a normal end, not a streak of dead ones.
      this.dead = { rooms: [...this.dead.rooms, this.room], unanswered: this.heardHost ? 0 : this.dead.unanswered + 1 };
      if (this.dead.unanswered < MAX_DEAD_ROOMS) void this.search(this.publicKind);
      else this.publicHost(this.publicKind);
      return;
    }
    if (this.hostId !== null && !paused && quiet > HOST_LOST_MS) {
      // Ask for a car again, keeping this one meanwhile (camera, and a pedal held through the outage, stay
      // on it): the same host, back after a blip, seats this peer where it was; a new host may move it.
      this.forgetHost();
      this.hostLost = true;
    }
    // The host left race or derby mode (its messages stop): so does this client. Only frames this client ran
    // while the host wasn't merely paused count: a hidden tab or a throttled host sends no race messages.
    if (!paused) {
      this.raceSilentFor += wallDt;
      if (this.derbySilentFor !== null) this.derbySilentFor += wallDt;
      this.game.race()?.advanceClock(wallDt);
    }
    if (this.game.race() && this.heardHost && this.raceSilentFor * 1000 > RACE_GONE_MS) {
      if (this.silentFor * 1000 > HOST_QUIET_MS && this.game.crowdLink() !== null) {
        if (!this.awaitsHost(t)) {
          // No host is left to run the city he is in: he leaves the room, and it goes on as his.
          this.leave();
          this.cityKeptAt = this.now();
          return;
        }
      } else {
        this.game.exitRace();
        this.lobbyLeft = null;
        this.heardGate = null;
        this.nextLeft = null;
      }
    }
    if (this.derbySilentFor !== null && this.derbySilentFor * 1000 > RACE_GONE_MS) {
      this.game.applyDerby(null, this.car);
      this.derbySilentFor = null;
      this.lobbyLeft = null;
    }
    if (this.hostId === null && !this.refused) {
      this.helloAcc += wallDt;
      if (this.helloAcc >= HELLO_EVERY) {
        this.helloAcc = 0;
        this.w.off = 0;
        this.w.u8(MSG.hello);
        this.w.u8(NET_VERSION);
        this.w.str(this.game.playerName());
        t.send(this.w.done());
      }
    }
    let newest = -1;
    for (let k = 0; k < RING; k++) if (this.ringOrder[k]! > 0 && (newest < 0 || this.ringOrder[k]! > this.ringOrder[newest]!)) newest = k;
    if (newest < 0) return;
    const count = this.ring[newest]!.count;
    if (count !== this.game.cars().length) {
      this.game.setCarCount(count);
      this.applied.length = 0;
      // In race mode the race director seats this peer (applySnapshot); in Fleet it follows its car.
      if (this.car >= 0 && !this.game.race() && this.derbySilentFor === null) this.game.seat.focus(this.car);
    }
    const latest = this.ring[newest]!;
    if (Math.abs(latest.realism - HANDLING.realism) > 0.5 / 255) this.game.setRealism(latest.realism);
    if (latest.weather !== this.game.weather()) this.game.setWeather(latest.weather);
    this.game.mirrorClock(PHASES[latest.phase] ?? "approach", latest.timeScale);
    for (let i = 0; i < count; i++) {
      const was = this.game.cars()[i];
      const f = latest.cars[i]!;
      this.game.matchCar(i, CAR_STYLE_IDS[f.style]!, VEHICLE_CLASS_IDS[f.cls]!);
      if (this.game.cars()[i] !== was) this.applied[i] = 0;
      this.game.hearCarEmpty(i, f.empty);
      this.game.hearCarPaint(i, f.paint);
    }
    const cars = this.game.cars();
    // A playing reel owns the cars; snapshots keep arriving for when it ends.
    // The host's world `INTERP_DELAY` behind this client's estimate of the host clock.
    const rt = this.now() / 1000 - this.offset - INTERP_DELAY;
    if (!this.game.reelPlaying()) this.drawnGen = drawSnapshots(this.ring, this.ringOrder, this.applied, cars, rt, wallDt, this.game, this.drawnGen, this.game.seat.mode === "global" ? -1 : this.game.seat.carIndex, this.ringDrives);
    this.ejects.due(rt, this.game);
    this.propsIn.due(rt, this.game);

    if (this.car < 0 || this.car >= cars.length || this.hostId === null) return;
    const seat = this.game.seat;
    const driven = this.game.drivenCar();
    const input = seat.mode === "drive" && seat.carIndex === driven && driven < cars.length ? seat.input(cars[driven]!, wallDt) : this.idle;
    this.sendAcc += wallDt;
    if (this.sendAcc < 1 / SEND_HZ) return;
    this.sendAcc = 0;
    this.w.off = 0;
    writeInput(this.w, input, this.resetWanted, input === this.idle ? 0 : seat.boost);
    // The packet with a reset goes reliably, after the get-ins and get-outs sent before it: lost, he sat in a car the host had him in no seat of.
    t.send(this.w.done(), this.hostId, this.resetWanted !== 0);
    this.resetWanted = 0;
    const link = this.game.crowdLink();
    if (link !== null) this.bodyWire.sendFoot(link, t, this.w, this.hostId);
  }
}
