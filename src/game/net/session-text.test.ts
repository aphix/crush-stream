import { describe, expect, it } from "vitest";
import { roomNoticeText, sessionText } from "./session-text.ts";
import type { NetStatus } from "./net-ports.ts";

const guestInPrivateRoom: NetStatus = {
  role: "client",
  public: null,
  finding: false, waits: false,
  room: "K7M2QX9P",
  tx: "rtc",
  selfId: "self",
  car: 1,
  lobby: null,
  nextIn: null,
  autoNext: null,
  gate: null,
  survivalCourse: { id: "", courses: [] },
  peers: [{ id: "host", rttMs: 30 }],
  snapHz: 30,
  bytesPerSec: 1024,
  problem: null,
  relayError: null,
  cityKept: false,
  unreachable: false,
};

const testCases = [
  { it: "when a guest is in a private room with the race on, then the chip names the room, the players and that the race is on", change: {}, expected: "Room K7M2QX9P · 2/8 · race on" },
  { it: "when a guest is in a public room's lobby, then the chip counts down to the start", change: { public: "race", lobby: 9 }, expected: "Joined · 2/8 · starts in 9 s" },
  { it: "when a host is alone in its public lobby, then the chip says it waits for players", change: { role: "host", public: "race", lobby: 12, peers: [] }, expected: "Waiting for players · starts in 12 s" },
  { it: "when a browser is still looking for a public room, then the chip says it is finding one", change: { role: "off", finding: true, peers: [] }, expected: "Finding a room…" },
  { it: "when the relay refused the guest, then the chip says why, first letter capitalised, instead of the room line", change: { relayError: "room full" }, expected: "Room full" },
  { it: "when the host runs another build, then the chip tells the guest to reload", change: { problem: "version" }, expected: "Different game version: reload" },
  // mutation: sed -i '/^  if (status.problem === "host-lost" /d' src/game/net/session-text.ts
  { it: "when nothing comes from the host of a city, then the chip says so and that the guest waits", change: { problem: "host-lost", gate: { min: 1, kind: "openworld", course: "", playlist: [], players: 2 } }, expected: "No word from the host: waiting…" },
  { it: "when nothing comes from the host of a race, then the chip says that the game is off until he is back", change: { problem: "host-lost" }, expected: "No word from the host: the game is off until he is back" },
  { it: "when nobody answered in the room, then the chip says it may be closed", change: { problem: "no-host", peers: [] }, expected: "Nobody is hosting this room: it may be closed" },
  { it: "when the relay refused the guest and the host is also paused, then the refusal wins", change: { relayError: "host taken", problem: "host-paused" }, expected: "Host taken" },
  { it: "when a host is alone in a private lobby that needs two players, then the chip says it waits for one more player", change: { role: "host", peers: [], gate: { min: 2, kind: "race", course: "oval", playlist: [], players: 1 } }, expected: "Waiting for 1 more player" },
  { it: "when a guest is in a private lobby that needs three players and two are there, then the chip says the room waits for one more", change: { gate: { min: 3, kind: "race", course: "oval", playlist: [], players: 2 } }, expected: "Room K7M2QX9P · 2/8 · waiting for 1 more" },
  { it: "when the lobby has its players and the viewer is the host, then the chip says it is ready to go", change: { role: "host", gate: { min: 2, kind: "race", course: "oval", playlist: [], players: 2 } }, expected: "Room K7M2QX9P · 2/8 · ready to go" },
  { it: "when the lobby has its players and the viewer is a guest, then the chip says it waits for the host", change: { gate: { min: 2, kind: "race", course: "oval", playlist: [], players: 2 } }, expected: "Room K7M2QX9P · 2/8 · waiting for the host" },
  { it: "when a public lobby has its players and counts down, then the chip counts down to the start", change: { public: "race", lobby: 9, gate: { min: 2, kind: "race", course: "oval", playlist: [], players: 2 } }, expected: "Joined · 2/8 · starts in 9 s" },
  { it: "when a campaign is between rounds, then the chip counts down to the next round", change: { public: "campaign", nextIn: 41 }, expected: "Joined · 2/8 · next round in 41 s" },
  { it: "when a guest is in an open-world room, then the chip says the open world, not that he waits for the host: the city has no Go", change: { gate: { min: 1, kind: "openworld", course: "openworld", playlist: [], players: 2 } }, expected: "Room K7M2QX9P · 2/8 · open world" },
  { it: "when a host is alone in its open-world room, then the chip says the open world, not that it is ready to go", change: { role: "host", peers: [], gate: { min: 1, kind: "openworld", course: "openworld", playlist: [], players: 1 } }, expected: "Room K7M2QX9P · 1/8 · open world" },
] as const satisfies readonly { it: string; change: Partial<NetStatus>; expected: string }[];

describe("given a session's status", () => {
  for (const testCase of testCases) {
    it(testCase.it, () => {
      expect(sessionText({ ...guestInPrivateRoom, ...testCase.change }), "chip text").toBe(testCase.expected);
    });
  }

  it("when the host is gone and the city goes on as the guest's, then the line over the game says so, and there is none in a room", () => {
    expect(roomNoticeText({ ...guestInPrivateRoom, role: "off", cityKept: true }), "out of the room").toBe("Lost the host: the city goes on without the room");
    expect(roomNoticeText(guestInPrivateRoom), "in the room").toBeNull();
  });

  it("when a search ended because the relay is out of reach, then the line over the game says so", () => {
    expect(roomNoticeText({ ...guestInPrivateRoom, role: "off", peers: [], unreachable: true }), "the line over the game").toBe("Can't reach the online rooms: try again in a moment");
  });

  it("when the lobby counts down, then the screen-reader line leaves the seconds out so only a state change announces", () => {
    const lobby = { ...guestInPrivateRoom, public: "race", lobby: 9 } as const;
    expect(sessionText(lobby, false), "without seconds").toBe("Joined · 2/8 · in the lobby");
    expect(sessionText({ ...lobby, lobby: 8 }, false), "one second later it is the same line").toBe("Joined · 2/8 · in the lobby");
  });
});
