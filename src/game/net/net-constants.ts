/** Netplay's rates, windows and limits (`NetPlay` in net-play.ts): host-authoritative snapshots out, inputs in, public rooms around them. */

export const SEND_HZ = 30;
export const KEYFRAME_EVERY = 30;
/** A changed wreck section rides along this many snapshots (cover for lost packets). */
export const REDUNDANT = 3;
/** Clients draw this far (s) behind the host's newest snapshot. */
export const INTERP_DELAY = 0.1;
export const RING = 8;
/**
 * A public-race client whose host stays silent for this long (ms) of its own frame time hosts a fresh room.
 * Frame time, not wall time: the client's own stalls (the engine's boot warm-up runs no netplay frames, a
 * hidden tab, a course loading) would otherwise read as a dead host, and it would leave a live room to host a
 * duplicate (measured: 3 of 10 public rejoins after a reload).
 */
export const HOST_WAIT_MS = 5000;
/** A guest that finds this many public rooms dead in a row (none ever answered) stops looking and hosts its own. */
export const MAX_DEAD_ROOMS = 3;
/** A public host waits this long (s) for players before the AI fills the empty seats and the race starts. */
export const LOBBY_S = 15;
/** The lobby's Go switch needs this many players (the host and one guest) until the host sets another (`NetPlay.setMinPlayers`). */
export const DEFAULT_MIN_PLAYERS = 2;
/** Seconds a finished public race shows its results before the next one starts (late joiners race then). */
export const RESULTS_HOLD = 12;
/** A campaign's whole stretch between rounds (its results, the highlight reel, the standings) lasts this long (s) on a host that auto-advances, then the next course loads. */
export const BETWEEN_ROUNDS_S = 60;
/** The race state is looked at every this many snapshots (5 Hz) and sent when it changed (`raceKey`), and with every keyframe (1 Hz). A derby's state goes at this rate every time. */
export const RACE_EVERY = 6;
/** A client in race mode with no race or derby message from its host this long (ms) leaves race mode: past two lost keyframes (the race state's slowest rate) and a bit. */
export const RACE_GONE_MS = 3500;
/** A public derby's field: peers plus AI up to this many cars. */
export const PUBLIC_DERBY_FIELD = 6;
/** A client asks the host for a car this often (s) until it has one. */
export const HELLO_EVERY = 0.5;
/** Host: a peer that dropped off the transport keeps its car this long (ms), so a connection blip doesn't cost its seat. */
export const SLOT_GRACE_MS = 10_000;
/** Host: a peer's car idles once its input is this old (ms): a stalled or hidden tab must not hold full throttle. */
export const INPUT_STALE_MS = 500;
/** Client: no word from its host this long (ms), and the host isn't merely paused, means the host is gone: ask any host for a car again. */
export const HOST_LOST_MS = 3000;
/** Client: no word from its host this long (ms) and the player is told that the link is waited for: past what a bad link loses in a row, long before he would think the city has stopped. */
export const HOST_MISSED_MS = 2000;
/** Client: after no word from its host this long (ms) the city is asked for again. What happens in it is told `EVENT_LEAD_TICKS` (6 s) ahead, but his own city is planned `PLAN_LEAD_TICKS` (2 s) ahead, and the log comes up to a second after the link: of an outage over 3 s he hears too late for his city to stay the host's. */
export const CITY_STALE_MS = 2500;
/** Client: no word at all from the host this long (ms of its own frames) as the race state runs out (`RACE_GONE_MS`) means the host is gone, not only out of the city: a live one sends 30 snapshots a second in any mode. */
export const HOST_QUIET_MS = 1000;
/** Client: a host heard again after `HOST_QUIET_MS` or more has at least this long (ms) to send his race state before his race mode is judged over: past one keyframe (1 s) and a bit. */
export const HOST_BACK_MS = 1500;
/** How long (ms) a player is told why he is in no room (`roomNoticeText`): long enough to read a line twice. */
export const ROOM_NOTICE_MS = 8000;
/** Most events a crowd message carries (the newest): at 11 bytes each it stays near 5.6 KB. */
export const CROWD_EVENT_LOG_MAX = 512;
/** A hidden host's heartbeat (ms): its tab draws no frames, so this is all its guests hear. */
export const HOLD_EVERY_MS = 1000;
/** `MSG.assign` car: the host refuses this peer (another build). */
export const REFUSED = 255;
/** A guest that has heard a bodies frame within this long (s) has a fresh one; with none, the link to the host's people is down and the guest draws from its own crowd, law and medics. */
export const BODIES_SILENT_S = 1;
/** The host sends a frame of people (`MSG.bodies`) with every this-many-th snapshot: 15 Hz. */
export const BODY_EVERY = 2;
/** Half the 16-bit sequence space (messages' `seq`): a sequence this far ahead of the last is behind it. */
export const HALF_SEQUENCE = 0x8000;
