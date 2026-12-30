import { ROOM_MAX } from "../../lib/multiplayer/rooms.ts";
import type { NetStatus } from "./net-ports.ts";

/** A client's session problem as the online entry words it (net-play.ts `NetStatus.problem`). */
const PROBLEM = {
  version: "Different game version: reload",
  "host-lost": "No word from the host: the game is off until he is back",
  "host-paused": "Host paused",
  "no-host": "Nobody is hosting this room: it may be closed",
} as const;

/** Why the session is stuck, if it is: the relay's refusal ("room full", "host taken", …) or the host's state. */
function sessionProblem(status: NetStatus): string | null {
  const refusal = status.relayError;
  if (refusal) return refusal[0]!.toUpperCase() + refusal.slice(1);
  // Only the open world goes on without him: a race or a derby is left after `RACE_GONE_MS`, and joined again when he is back.
  if (status.problem === "host-lost" && status.gate?.kind === "openworld") return "No word from the host: waiting…";
  return status.problem && PROBLEM[status.problem];
}

/** What a player is told over the game when he is in no room and did not choose it; null when there is nothing to tell. */
export function roomNoticeText(status: NetStatus): string | null {
  if (status.unreachable) return "Can't reach the online rooms: try again in a moment";
  return status.cityKept ? "Lost the host: the city goes on without the room" : null;
}

/**
 * What this session is doing, in a line (the chip's text; a stranded or refused guest says why). `seconds` false
 * leaves the lobby countdown out, so the line only changes when the state does (the screen-reader copy).
 */
export function sessionText(status: NetStatus, seconds = true): string {
  if (status.finding) return "Finding a room…";
  const problem = sessionProblem(status);
  if (problem) return problem;
  if (status.waits) return "Waiting for players: play on";
  const players = status.peers.length + 1;
  const where = status.public ? (status.role === "host" ? "Hosting" : "Joined") : `Room ${status.room}`;
  if (status.nextIn !== null) return `${where} · ${players}/${ROOM_MAX} · ${seconds ? `next round in ${status.nextIn} s` : "between rounds"}`;
  const gate = status.gate;
  if (gate) {
    // The open world has no Go and no count to wait for: its lobby is the game.
    if (gate.kind === "openworld") return `${where} · ${players}/${ROOM_MAX} · open world`;
    const need = gate.min - gate.players;
    const more = `${need} more${status.role === "host" && players === 1 ? (need === 1 ? " player" : " players") : ""}`;
    if (need > 0) return status.role === "host" && players === 1 ? `Waiting for ${more}` : `${where} · ${players}/${ROOM_MAX} · waiting for ${more}`;
    const lobby = status.lobby === null ? null : seconds ? `starts in ${status.lobby} s` : "in the lobby";
    return `${where} · ${players}/${ROOM_MAX} · ${lobby ?? (status.role === "host" ? "ready to go" : "waiting for the host")}`;
  }
  if (status.lobby === null) return `${where} · ${players}/${ROOM_MAX} · race on`;
  const start = seconds ? `starts in ${status.lobby} s` : "in the lobby";
  if (status.role === "host" && players === 1) return `Waiting for players · ${start}`;
  return `${where} · ${players}/${ROOM_MAX} · ${start}`;
}
