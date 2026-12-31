# Multiplayer

Owner's target (2026-10-01): deformation need not be identical on every machine, but the **final mesh
and the collision touchpoints must be**. So one machine simulates, everyone else draws what it says.

## Transport

| Option | Runs locally | Runs on Vercel | Cost / limits | Verdict |
|---|---|---|---|---|
| WebSocket server in a Vercel Function | yes | only with Fluid compute; each socket is pinned to one instance and closes at the function's max duration (300 s Hobby, 800 s Pro); no shared memory across instances [1][2][4] | reconnect churn every few minutes, no room state | no |
| WebRTC DataChannels, signaling over `/api/rtc` (PGLite) | yes | yes: signaling is short polls, game data never touches Vercel | free; STUN only, so some strict NATs fail without TURN (Cloudflare Calls TURN, Twilio, metered.ca) [10] | **chosen** |
| PeerJS cloud broker | yes | yes | third-party broker, same NAT caveat | no: the template already ships the same thing |
| PartyKit / Cloudflare Durable Objects | `partykit dev` | separate deploy | one stateful object per room, WebSocket hibernation | the upgrade path for 16-player rooms or a server-side host |
| Ably / Pusher / Liveblocks / Supabase Realtime | yes | yes | per-message quotas, built for pub/sub and presence rather than 30 Hz binary snapshots | no |
| BroadcastChannel (same origin, same browser) | yes | n/a | none | **local smoke tests only** |

Sources: research note `.extraResearch/perplexity/90-vercel-realtime-transports.md`;
[1] https://vercel.com/docs/functions/websockets · [2] https://vercel.com/docs/functions/limitations ·
[4] https://vercel.com/kb/guide/do-vercel-serverless-functions-support-websocket-connections ·
[10] https://developers.cloudflare.com/api/resources/calls/ · Gaffer On Games, *Snapshot Interpolation* /
*Snapshot Compression* (https://gafferongames.com/post/snapshot_interpolation/,
https://gafferongames.com/post/snapshot_compression/), summarized in `.extraResearch/perplexity/91-snapshot-netcode.md`.

The pick is a P2P kit: `src/lib/multiplayer/p2p.ts` (`P2PRoom`: full-mesh WebRTC,
perfect negotiation, an unreliable `state` channel and a reliable channel, ping RTT), signaled by
`src/routes/api/rtc.ts` → `src/lib/multiplayer/signaling.server.ts` (a polling relay on the app database). Its tables are `migrations/0002_webrtc_signaling.sql`. Peers whose polls land on
different instances with no shared database never see each other (measured with two instances of one
node-server build: each roster holds only its own peer, and a signal across instances gets 403), so the
relay runs on one node server. The PGLite fallback (`vite dev`, the VPS node server) applies the
migrations before its first query. The game code only sees
`NetTransport` (`src/game/net/transport.ts`):

```ts
abstract class NetTransport {
  readonly selfId: string;
  onMessage: ((from: string, data: Uint8Array) => void) | null = null;
  get error(): string | null; // why the relay refused this peer (room full, host seat taken); null without a relay
  abstract send(data: Uint8Array<ArrayBuffer>, to?: string, reliable?: boolean): void; // unreliable, unordered unless reliable; to = one peer, else all
  abstract peers(): readonly { id: string; rttMs: number | null; host?: boolean }[]; // host: the relay roster's tag
  abstract close(): void;
}
```

Subclasses: `BroadcastTransport` (two tabs of one browser; reliable already, it ignores `reliable`) and
`RtcTransport` (wraps `P2PRoom`; binary frames go over its unreliable `state` channel, or its ordered
`reliable` one when asked; overrides `error` with the relay's refusal). A PartyKit transport would be a third subclass.

## Authority

Host-authoritative. The host's engine runs everything it runs today: physics, crush, breakage, FX.
Each peer owns one car through a **controller slot** (`player` on its own machine, `remote` on the
host). Clients:

- never step physics, crush, breakage or `followGroup` on any car (`engine.net.client` skips the
  fixed-step loop and `updateSkin`);
- sample their own `DriverSeat` as today and send the shaped `DriveInput` (throttle, steer, brake,
  ebrake, boost) to the host at frame rate, capped at 30 Hz;
- render host snapshots ~100 ms in the past, interpolating between the two that bracket render time.

The host applies the latest input per remote car in the fixed step, right after its own seat
(`net.drive(cars, dt)`), so a remote car is driven by the same `applyDrive` call as the local one.

Not in the prototype: client-side prediction of the client's own car. It costs a second
simulation of that car plus reconciliation on every snapshot, and the round trip (one frame on a
LAN, ~50-100 ms on the internet, plus the 100 ms buffer) is tolerable for an arcade crash toy. Add
it after measuring how the delay feels: predict pose only while the car is kinematic (no crush),
snap to the host once it is `crashed`.

## What a snapshot carries

The mesh and the colliders are functions of a small state; everything else is either derived or
host-only.

| State | Why | Encoding | Bytes |
|---|---|---|---|
| Pose: `group.position`, yaw / pitch / roll, `velocity`, `angular.y`, `crashed`, `marked`, `vaporized`, `falling`, `driverOut`, `empty` (version 81: nobody is in the car and a player may take it; the top bit of the body byte), body style + vehicle class, boost meter, wheelspin | rigid placement; velocity for wheels; whether the car stands otherwise than as built (`carriesWreck`, version 78: crashed, load-crushed, scratched, or a pane, lamp or part off its rest), so such a car sends its wreck section and a client whose car is not whole repairs it when the host's is; the Fleet disc edge's fake fall and smoke; the body the client must build (a host's class pick rebuilds car 0); whether the driver was thrown out (a race gives that car neutral input); the driver's bottle (version 16); how far the driven wheels' tread runs ahead of the body (`drive.spinSpeed`, version 25), which the client's gauge reads for gear and revs and its wheels draw | u8 flags (1 crashed, 2 wreck follows, 4 vaporized, 8 falling, 16 sirens, bits 5–6 `driverOut`: 0 at the wheel, 1 windshield, 2 left door, 3 right door, 128 marked), u8 style/class, u8 meter (0–254 empty to full, 255 no nitrous), u8 wheelspin (0.25 m/s a step, 63.75 m/s the top), f32×3, i16×3 (1e-4 rad), i16×3 (0.01 m/s), i16 (1e-3 rad/s) | 30 |
| **Body**: the 20 control particles' current body-frame positions (`MassNode.local`), popped masses, `massActive`, `drivetrainAlive`, `engineTravel`, `killTravel`, each face's load crush and baked depth (`crush`, `crushBaked`, version 39) | the live hulls (`liveHulls` / `liveCrushHulls`) read only `local`, so these are the collision touchpoints; engine travel over kill travel (class × realism) is the graded damage; the face depths are what a dent is on the host (a client that holds them clears them with `resetVisual`) | i16×60 (0.5 mm), u32, u8, i16×2, i16×10 (0.1 mm) | 149 |
| **Skin**, as of the last skin bake: the particles (`massPos`), each shape cluster's skin map (`skinM`, 16 × 3×3), popped hubs, `deepCrush` / `bidirectional` / lattice; plus the 20 sensor compressions, impact point + inward axis, wrinkle amplitude, buckle, squash | `skin()` writes every vertex from exactly these. After the crush window closes the host mesh stays frozen at the last bake while `local` drifts and the shape-rest rebase resets every `skinM`, so the bake keeps its own copy (`bakeLocalSkin`) and the client re-skins from that | i16×60, i16×144 (1/8192), u32, i16×20, i16×9 | 470 |
| **Parts**: per detachable part slot (bumpers, bonnet, boot, doors, mirrors: 8, the six body panels (two quarter panels, four arch flares), plus the police light bar; every style sends 15 slots so all cars share one layout) detached / folding / latched, `hingeT`, door `theta`, `mirrorFold`; each loose part's world pose; lamp intact bits; glass pane states; loose-wheel bits and each loose wheel's world pose | part transforms and the panels' visibility; a body panel's shell and dark under-panel are rebuilt on the client from its hinge value on the client's own skin (dents on torn parts are host and replay only) | u8 + i16×3 per part, + f32×3 + i16×4 per loose part or wheel, u8, u16, u8 | 109 + 20 per loose part or wheel |
| **Paint**: the scratch strokes slides cut (`PaintScrapes.list`, at most 32; version 42): each a face, two texel ends on it, a width and a severity | a guest draws them on its own wear mask (`PaintScratches`), texel for texel the host's, since the mask is a function of the list alone; a car driving into view already has its mask; a full list merges its two nearest strokes, so it never outgrows 32 | u8 count, then u8×6 per stroke | 1 + 6 per stroke |
| **Hits**: the small dents and bullet holes in the paint (`PaintHits.list`, at most 32; version 102), and where each pane's cracks start | a guest's paint reads the same list | u8 count, then u8×8 per hit; u8×6 | 7 + 8 per hit |

Body + skin + parts + paint + hits form one **wreck section** (736 bytes + 20 per loose part or wheel + 6 per scratch stroke + 8 per hit; 729 before the hits, `NET_VERSION` 101; 728 before the paint's stroke count, `NET_VERSION` 41; 708 before each face's load crush, `NET_VERSION` 38; 666 before the six body-panel slots, `NET_VERSION` 5; 659 before the ninth slot, `NET_VERSION` 4), sent only for
`marked` cars (`carriesWreck`: an open door, a cracked pane or a missing mirror is enough; a door a civilian's clip swings is not, since every peer plays the clip, `setClipDoor`). Header: type u8, keyframe u8, seq u16, host time f64 (s), car count u8, realism u8
(the host's `HANDLING.realism`, which the client adopts), the host's weather u8 (its place in `WEATHER_CHOICES`, adopted too outside the open world), crash phase u8, time scale u16 = 18 bytes. Input (client → host): type,
throttle i8, steer i8, brake u8, ebrake/boost/respawn bits = 5 bytes. `hello` (client → any host):
type, `NET_VERSION` u8, the player's name (u8 length + UTF-8; since version 3). The host cleans the
name as untrusted (`cleanName`: whitespace folded, control / bidi / zero-width characters dropped,
combining marks capped, 16 characters); a hello without one (the old layout) is seated as "Player N".
`assign` (host → one client): type, car u8 (255: refused), `NET_VERSION` u8.
`hold` (hidden host → all): type only. `reelPart` (host → all, on the reliable channel; version 10, before it one `reel`
message of at most 240 KiB): one 32 KiB frame (`message-parts.ts`: type, flags `FIRST` 1 / `LAST` 2, up to 32 KiB) of the reel
message `MSG.reel` (type, seed u32, the host-clock second the reel starts at (f64), then every clip deflated, `reel-codec.ts`);
sent once, when a race ends, so a reel of any size gets every clip past the relay. A client moves the start onto its own clock with the
snapshot clock offset and draws no snapshots while the reel plays ([HIGHLIGHTS.md](HIGHLIGHTS.md)).
**`MSG.eject`** (9, `writeEject`; reliable, host → every client): a driver was thrown out of a car. Type, the host clock (f64, the
clock snapshots carry), car u8, pane + police bits u8, then 22 f32: the torso's start (world position, car-local position,
out-of-the-pane direction, orientation) and his velocity relative to the car, the car's own, and the somersault spin: the
`Ejection` the host's sim made (`EjectionWatch`, [RACE_DESIGN.md](RACE_DESIGN.md)), every number f32-exact. A client queues it
(`EjectQueue`) and launches the dummy when its draw time (the host clock `INTERP_DELAY` behind) reaches the event's, so he
leaves with the car it is drawn leaving; a reel that plays drops it. 100 bytes, a handful a race.
`NET_VERSION` (`codec.ts`, whose comment lists every version; 81 added a car's `empty` bit, 78 widened `marked` to any car not as built, 43 added `MSG.crowd` and the `openworld` game kind, 42 added the paint's scratch strokes to the wreck section and made flag 128 `marked` (a load crush or scratches), 39 added the `dented` flag and each face's load crush to the wreck section, 34 doubled a `MSG.look` spray bitmap to 256 x 256, 33 let a `MSG.look` spray carry the player's own ink colours, 27 shaped and thinned `MSG.race`, 26 added the campaign game kind, the lobby gate's course and playlist and the between-rounds clock, 25 the wheelspin byte, 10 moved the reel to `MSG.reelPart` frames, 8 added `look`/`driverOut`/`MSG.eject`) is bumped on any layout change:
a host answers another build's hello with a refusal and a client refuses another build's assign, so
mixed builds (an auto-deploy mid-session) say "reload" instead of misreading snapshots.

Host-only (never sent): masses' velocities and `world` (client sets `world = group · local`),
cluster plastic `Sp` and shape rests, beams, contact timers (`contactAt`, `lastContact`, `prevYaw`,
`rateYaw`), the squeeze fields (`endAgo/endReach/endSqueeze`), door `omega` / `load`, loose-part
velocities. A client that becomes host (migration) needs these; see below.

A wreck section rides along when its quantized bytes changed within the last 3 snapshots
(redundancy for lost packets), and in every **keyframe** (1 Hz, and right after a join). A car the
snapshot says is neither crashed nor marked gets `resetVisual()` on the client. A door swinging open or shut (0.3 s) is about 12 sections, 9 KB; one
standing open, or any other car not as built, is the keyframe's one section a second (729 B/s); a shut door sends nothing. Proper acked-baseline delta
compression (Gaffer) is the upgrade if crash bursts saturate links.

**Scene clears.** The snapshot header byte carries the host's clear count (`Snapshot.clearGen`, bits 1-7 beside the keyframe flag; mod 128), bumped by `CrashEngine.clearScene` on every scene change, loop, reset and race start. A client that draws a snapshot whose count differs from the last one it drew runs the same `clearTransients` first (torn parts and loose wheels of every built car, hidden ones too, dummies, fx pools, downed poles), then poses and applies the new scene's wreck sections on clean cars. The first snapshot after joining or after a lost host clears nothing, a playing reel postpones it to the reel's end, and an older host's 0 never clears. The bits were spare, so the layout and `NET_VERSION` stand.

Interpolation: the client renders 100 ms behind its estimate of the host clock (smallest seen
local − host time, relaxing 1 ms per snapshot). Position and velocity lerp and the orientation slerps
between the two snapshots around render time; a car placed between them (a respawn: over `TELEPORT_M`, 5 m, off where its
speed took it, the bound the host's own `PoseBlend` uses) is drawn where it landed; the wreck section snaps, applied once from the
newest snapshot at or before render time. The client's body is then skinned, held off its own drawn tyres, smoothed and its parts posed in the host's order and on the host's LoD
(`drawNetSkin`, `updateSkin`), at most `SKINS_A_FRAME` (4) cars a frame: the followed car, then the longest waiting. A car the camera cuts or turns to is not left to wait
(`flushVisibleSkins`, `enterNetView`): the followed one and up to three more are drawn whole before the frame is, any further ones without their tyre hold until their turn. A car whose skin is not due (the same bake sent
again, no wheel moved by half a millimetre) costs a comparison; one that waits, off camera or for its turn, keeps its last skin whole, tyre hold included.
Loose parts therefore move at the snapshot rate. Once snapshots stop changing the client sits
exactly on the host's last state, which is what the consistency target needs.

### Bandwidth (estimate, per client, host → client)

Payload per snapshot = 17 + 35 × cars while nobody is crushing, 4 of them how the car is driven (`drive-wire.ts`: brake, boost, slide, wheel lock and spin,
handbrake, throttle, the wheels on the ground; a guest's lamps, sounds, marks and boost bottle read them as the host's do); a car inside a crush window adds
659 bytes (+20 per loose part or wheel). WebRTC adds ~60 bytes per packet (IP/UDP/DTLS/SCTP).

| Cars | Steady payload | Steady @ 30 Hz incl. overhead | Steady @ 20 Hz | One car crushing @ 30 Hz | Keyframe, all crashed |
|---|---|---|---|---|---|
| 2 | 87 B | 4.4 KB/s | 2.9 KB/s | +19.8 KB/s | 1.4 KB |
| 8 | 297 B | 10.7 KB/s | 7.1 KB/s | +19.8 KB/s | 5.5 KB |
| 16 | 577 B | 19.1 KB/s | 12.7 KB/s | +19.8 KB/s | 11.0 KB |
| 32 | 1137 B | 35.9 KB/s | 23.9 KB/s | +19.8 KB/s | 22.0 KB |

The host uploads that once per client: 16 players at 30 Hz is ~285 KB/s (≈ 2.3 Mbit/s) steady and
spikes past 1 MB/s when several cars crush at once. So P2P hosting is for ≤ 8 players (the
template's own guidance); 16 needs 20 Hz plus a relay that fans out one upload (PartyKit room).
A keyframe is one message on the unreliable `state` channel (`hostFrame` writes every crashed car's
wreck into it; there is no split). Encoded with the shipping layout, it passes the 16 KiB safe
DataChannel size at 24 crashed cars with nothing loose (16 505 B), at 20 with every panel loose and at
18 with every panel and wheel loose; the field allows 32 (`MAX_CARS`). Above 16 KiB the message still
goes (SCTP fragments it) but a lost fragment loses the whole keyframe, so the client waits for the
next one (1 s). Splitting per car is the fix if large crashed fields show that. Inputs cost 150 B/s per client. The host sends at
most one snapshot per rendered frame, so a host below 30 fps sends at its frame rate.

## Hosting and joining (one flow for every game)

One online entry (`src/components/online-entry.tsx`) hosts and joins a **race**, a **campaign**, **Survival**, a **derby** and the **open world** the same way. Offline it is two buttons: **Play online** and **Online**, whose panel has two tabs.

- **Play online** (`play-online.tsx` → `NetPlay.publicMatch(kind)`): one tap joins the best open public room of the game the player is looking at, or hosts one (`publicKindOf` in `scene-picks.ts`: the open world, a derby, Survival, the campaign when the setup menu is on one with a course ticked, else a race). A room it hosts takes the menus' current picks: the race's course and rules, the campaign's ticked courses, Survival's course; it waits for 2 players, as the Host form does by default. The button gives way to the chip with Leave while it searches; Leave ends the search, on a phone too. Where the chip is not on the screen (a phone at the wheel, in a race or watching a car) the line over the game (`RoomNotice`) says "Finding a room…" with its own Leave, so a search never runs unseen; that line also speaks every search to a screen reader, and the entry speaks the session. A search ends by itself when the player has begun something else since the tap: another race or Survival run (`NetRace.matchOn`), or a scene of another game (`NetPlay.search`, asked before it joins or hosts). A second tap does nothing. As with the Join list there is no confirmation, in a race or on foot in the city. With the relay out of reach the search ends, the player stays where he is, and one line over the game says so for 8 s (`roomNoticeText`). With nobody online his scene does not change: his room is listed and he plays on (`waitForGuests`; the chip says "Waiting for players: play on", `inRoom` stays false, so every scene and slow motion is his). The first guest is let in (`letIn`): into the match that runs, if it is the room's game, where he watches its end and the lobby follows its results; else both go to the lobby.
- **Host** (`online-host.tsx` → `NetPlay.hostRoom(HostRoom)`): the game; its options (`game-options.tsx`: a race and Survival take a course, a campaign the playlist, each course with its weather mark; every game but the open world the Weather row); **Public** (listed for anyone) or **Private**; for a private room the **password**, which is the room code (typed, or 8 generated characters), with the link and QR code to pass on; the **players to wait for** (the lobby stepper, 1 to `ROOM_MAX`); then Host opens the Havana lobby. A campaign needs at least one course ticked.
- **Join** (`online-join.tsx`): the live list of every game's open public rooms (`GET api/rtc?list=public`, no `kind`: each row names its game, its course or its number of courses, players/8 and stage) with a Join button, and, under it, a private room's password with Join room. `NetPlay.publicJoin(room, kind)` / `join(code, tx)` are the only joins; links (`#room=CODE`) and a retried guest (`Host this room`) route to the same calls.
- **Public or private is the relay's, not the game's.** A public room is named `pub-<kind>-v<NET_VERSION>-XXXXXX` (kind `race`, `campaign`, `survival`, `derby` or `openworld`) and its host tags every poll `<stage>.<course>` (a race `lobby.oval`, Survival `lobby.havana`, a campaign `lobby.3` for three courses, a derby `lobby`, the open world `lobby.openworld`); the relay lists only `pub-` rooms (`KIND` in `signaling.server.ts` filters one game when asked). A private room's code never starts with `pub-` (the field allows `[A-Z0-9]`, ≤ 12), so it is never listed and carries no tag. The **password is the code**: a guest under another password lands in an empty room and its chip says "Nobody is hosting this room"; there is no listed-and-locked room and no password field in `hello`.
- **Players to wait for** is the lobby's `minPlayers` for every game and both kinds of room (the Host form sets it, the lobby gate's stepper changes it): Go works at that many players, and a public lobby's countdown holds at `LOBBY_S` below it.
- **The lobby is the same for every game.** `LobbyGate` shows the host's game, its course or playlist (everyone reads them from the gate) and its weather (the host's, which every snapshot carries), and gives the host the same `GameOptions` the Host form has, the players stepper, Go and Reset scene. A private room's host may change the game there; a public room's game is the one its name says.
- **Where the entry sits.** In a room's lobby a phone shows the Menu button and the room's chip, though the player drives there: nothing is raced yet that Pause could stop, and Go, the code and Leave are behind the chip. On a touch screen "Online" is its icon alone, so both buttons fit the 152 px a 360 px phone leaves beside its top strip, and a menu's header corner. Watching a car, a phone hides it, on its side too (Prev and Next stand there), but for the chip of a room. Under the title; while any race menu is open (setup, pause, results, standings, Survival's) it moves into that menu's header corner (`online-slot.ts`, `MenuShell`), inside the menu's box, so it is never covered by the menu's backdrop and never over its text. The panel is `fixed` to the screen under the pill and keeps its keys to itself (Esc closes it; Enter and arrows do not reach the menu behind).

### Campaign over the network

The host owns one `Campaign` (the existing co-op campaign, below); what the network adds is how it is chosen, started and moved on.

- **Playlist:** the host's pick in the Host form or the lobby (`NetPlay.setPlaylist`, tap order is play order; ids the course menu does not list and repeats drop, at most `MAX_PLAYLIST` = 16). It rides `RaceNetState.gate.playlist` (with `gate.course`, the course of a race or Survival run) to every guest, and a public room lists the number of courses in its tag.
- **Go** (`kind` `campaign`) seats everyone, sets `RaceOptions.campaign` to the playlist and sends the director `{ type: "campaign" }`: every peer races course 1 on the host's field (the peers seated at that moment; a later peer spectates and joins with the next campaign). Go does nothing while the playlist is empty.
- **Course changes need no message of their own:** each round's snapshot carries `trackId` and the campaign table (`round`, `tracks`, standings), so a guest loads the next course when its snapshot's course changes, and the standings screen follows the host's `standings` flag.
- **Between rounds** a round's whole stretch (results, the highlight reel, standings) lasts `BETWEEN_ROUNDS_S` = 60 s from the moment the round ends, then the host's director moves on (`NetRace.advance`: score the round, or replay it when no human finished first as in a solo campaign, then the next course; after the last course the setup menu, which the room replaces with the lobby). The race message's `next` is the seconds left, so every peer's chip reads "next round in N s". The host's **Next** works at any time and skips ahead. The panel's checkbox **Auto next after 1 minute** (host only, default on, kept in this browser under `crush.net.autonext`) switches the clock off: the room then stays on the results until the host presses Next, and switching it on again gives a fresh minute.
- **After the last round** (the host leaves its last standings, or the clock runs out) everyone is back in the Havana lobby with the same playlist ready; a public room's countdown starts again.
- **Wire:** `NET_VERSION` 26: `GAME_KINDS` gains `campaign`, the gate carries `course` and `playlist`, and the race message `next`. REPLAY is unchanged. An older peer refuses a 26 host's hello (and vice versa), as for any version bump.

## Rooms, joining, migration

- **Private room**: the password (the room code) typed into the Host form (`[A-Z0-9]`, ≤ 12) or, left empty, generated: 8
  characters from `crypto.getRandomValues` over a 32-character alphabet (40 bits), so live rooms
  can't be found by guessing (the old 4 characters from `Math.random` were ~1.7 M codes). The form
  is in the online entry's Host tab (Private; link "Internet (WebRTC)" or "This browser (tabs)"; the Join tab takes the same password). The room's code is shown big with "Copy link" (and "Share" where the browser has it): `origin + BASE_URL + #room=CODE` (plus `&tx=bc` for tabs), the share hash ([`CONTROLS.md`](CONTROLS.md#shareable-url)), which joins on load; the older `?net=join&room=CODE` still joins too (`useDeepLinkJoin`, once per page load, in any scene, bench pages included). `?net=host&room=CODE`
  only fills in the Host form with a private room under that password (hosting takes a click). A link's code (query or `#`) is uppercased as the field does, and
  one the field would refuse (a `pub-…` name, longer than 12) is ignored, so a crafted link can't
  make a visitor host a public room or poll a dead code forever. Every net URL is built from `import.meta.env.BASE_URL`, so
  the app works under a base path (`APP_BASE=/crush/` on the VPS). Under WebRTC the panel also
  shows the link as a QR code (`src/lib/qr.ts`: ~200-line dependency-free encoder, byte mode, level
  M, versions 1–10). Verified: 49 strings of 1–210 bytes across versions 1–10 decode with jsQR, and
  the on-screen QR decodes to the copied link, including under `vite dev --base /crush/`.
- **Public rooms** (all four games): the relay lists open public rooms
  (`GET api/rtc?list=public[&kind=…]`: rooms named `pub-<kind>-v<NET_VERSION>-XXXXXX` with a free seat whose
  `host`-tagged peer polled in the last 15 s, most distinct addresses (`addrs`) first, ties in random order, each with
  its player count and its host's match tag), and a player joins one from the Join tab, or the matchmaker (`publicMatch`, the Play online button; the same search runs when a joined room's host died) joins the best open room of the game or hosts a new one. The client ranks by `addrs` too (then the lexically first name, the same room on every screen):
  `players` only shows and tests for a full room, since one address can pad a room with idle peers. A host's tag is
  on its very first poll (`P2PRoom.join` waits one microtask, so the mode a public host enters in the same call is
  in it): the relay row is created tagged. Measured (Chromium, `vite dev`): the room is listed with `lobby.oval` 19 ms
  after the host's role flipped. A weak host's solo AI count comes back on Leave even when race mode closed first.
  - **Lobby**: every room, public or private, opens in the Havana lobby (Play online's own only once a guest is there) (see "Lobby" below). A public host waits there for
    `minPlayers` players (2 by default), then counts `LOBBY_S` = 15 s down (or starts at once when the room fills; the Go
    switch starts it early), and the game starts with every peer seated as a `remote` slot and AI in the rest. A room short of
    players holds the countdown at 15 s, so the timeout never starts a game below the minimum. A finished match shows its
    results for 12 s, then everyone is back in the lobby.
  - **Dead rooms**: a host that closes its tab sends `leave` on `pagehide`; one that crashes stops
    polling and drops off the list within 15 s. A client that joined a room whose host has gone
    (no word from it for 5 s of the client's own frame time) searches again with every room it gave up on
    this session skipped: another open room, else a fresh one of its own. Three rooms in a row that never
    answered make it host at once instead of trying a fourth; a room that answered and then lost its host is a
    normal end and does not count. Leave and the player's own Play online forget the list.
    Measured: host tab closed, second page presses Public race 0.5 s later. Before: it joined the dead
    room and sat at 0 snapshots/s for the whole 10 s probe. Now, normal close: a fresh room at once.
    `leave` dropped (a crashed tab): two runs, one joined the dead room and hosted a fresh one after
    5.0 s, the other got a fresh room at once.
  - **Stalls are not deaths**: both windows tolerate a tab that stops running for a while. The
    client's 5 s counts only its own frames (each capped at 0.1 s by the engine), because the
    engine's boot warm-up runs no netplay frames for seconds after a load. On wall time, a player
    who reloaded mid-race and rejoined got its first frame after the warm-up, read the host as
    silent, and hosted a duplicate (3 of 10 public rejoins on the `/crush/` node build; private
    rejoins 10/10). The relay's 15 s covers a host whose polls stall while it warms its first
    course (5.6–8.6 s measured). With 5 s, a player pressing Public race during that stall saw no
    room and hosted a duplicate (3 of 3 runs with B pressing 5.2 s after A).
  - **Matchmaking** (`src/game/net/matchmaking.ts` `findMatch`; pure of the network and the clock, tested with a
    stubbed list and a virtual clock, `matchmaking.test.ts`):
    - *Viable room*: same kind, same build (the room name carries `NET_VERSION`, so a search never lands in a
      room it would be refused from), not full (`ROOM_MAX`), not the room being left. *Best*: a match that has
      not started (host tag `lobby` or `over`: the next one starts within ~30 s) before one running (a late
      joiner spectates until it ends), then the fullest, then the lexically first name, which is the same room
      on every searcher's screen.
    - *Capable device* (`AutoFx.canHost()`: its highest tier that held this session is not "minimal", judged on
      the main thread's total, sim included: Auto's own tiers judge the draw alone, so a phone whose draw has room
      lifts its tier and is still no host, `docs/CINEMATIC.md` Auto; a hardware desktop is fit before its load
      check, after it holds 57 fps, and when it steps down to low; a phone, software GPU, desktop under 57 fps
      at its check, or one that fell to minimal is not): joins the best room;
      none: pauses a random 0–600 ms (`BACKOFF_MS`), looks once more, then hosts a full field.
    - *Weak device*: keeps looking, polling the list every 2.5 s (`SEARCH_POLL_MS`), for 12 s plus up to 3 s
      of jitter (`WEAK_WAIT_MS`, `WEAK_JITTER_MS`; it joins the first room that shows up), then hosts a smaller
      field (the player plus 3 AI, derby 4 cars, instead of 7 AI / 6) and gives its race setup's AI count back
      when it leaves. The UI says "Finding a room…" meanwhile.
    - *Relay out of reach* (offline, rate limited): the player's own search ends and he stays where he is. A guest
      whose host died hosts at once, weak or not; others can still find that room later.
    - *Simultaneous clicks*: whoever hosts re-checks the list 1.5 s and 4 s later (`TWIN_CHECKS_MS`) while its
      room is empty: the lexically first of the rooms made in the same moment stays and the others join it,
      so searchers who pressed together end in one room. Only an empty room moves, so nobody is stranded
      by a merge. Two rooms that each got a joiner before their hosts compared notes stay two (both live, with
      players). Measured in a seeded model of the relay (`matchmaking.test.ts`: list 60-180 ms, a new room listed
      after 125-375 ms, a join seated after 125-375 ms): two capable players pressing in the same instant, 300 of
      300 seeds end in one room of two; five players (60 % capable) pressing within 300 ms, 197 of 200 seeds end in
      one room of five, the other 3 in two rooms, with no player alone and no guest stranded.
      Two Chromium pages over WebRTC (`vite dev`, both capable): Play online in the same instant, 2 of 2 runs merged
      into one relay room of two in 3.1 s and 2.8 s.
    - *Host tag*: a public host sends `meta=<stage>.<course>` (`lobby.oval`, `running.oval`, `over.rally`; Survival `lobby.havana`; a campaign the number of its courses, `lobby.3`; a derby
      sends no course) on every relay poll, stored on its peer row (`migrations/0005_webrtc_peer_meta.sql`,
      ≤ 32 chars of `[a-z0-9._-]`, replaced by the next poll, kept by one without a tag, never read from a
      guest) and listed beside the room. A relay without the column lists rooms without a tag: they rank like
      a lobby room and the list names them "Open"; so does a new host for its first ~2 s (its registering poll
      goes out before its race is up; the next heartbeat carries the tag).
  - **Online entry** (`src/components/online-entry.tsx`; "Hosting and joining" above has the flow): the one place for public and private play, in every scene except
    the solo clip view, the results reel and `?bench=` pages (no online UI there). It sits in the title's column of the HUD
    grid (`hud.tsx`), directly under the title at the top left, and moves into the corner of the open race menu's header (`online-slot.ts`)
    while one is up. Before, only the setup card had a copy (a fixed overlay), and under every other menu (pause, results, standings,
    Survival's) the title-column pill sat below the menu's `z-30` backdrop, drawn but dead (measured: the element at its centre was the
    backdrop). Offline it is Play online and the Host and Join tabs behind Online; in a session it is a status chip ("Finding a room…", "Room K7M2QX9P · 2/8 · race on",
    "Waiting for players · starts in 9 s", "Joined · 2/8 · next round in 41 s", or the session's trouble: "Room full", "Host paused", …; `sessionText`) with Leave and a chevron that opens the
    session panel: a private room's password with Copy link and Share and its QR code, then players, car, snapshot rate, the lobby gate and
    the campaign's auto-advance checkbox, the countdown and each peer's ping. The Join list polls the relay every
    10 s collapsed, 4 s open, only while the Join tab is open, never while the tab is hidden, and doubles its wait (to
    60 s) after each failure (`RoomPoller`; the relay allows 10 requests/s per address). Leave in race mode closes a guest's race mode (it ran on its host's) and sends a host back to
    the race setup menu (`leaveFollowUp`); in the open world, guest or host, he stays in the city ("Leaving the room" below), and in any other scene the scene stays as it is. The chip's screen-reader line (the only live
    region) leaves the countdowns out, so a state change announces and the seconds do not. Buttons are 44 px tall on
    phones (32 px from `sm`); the chip and the buttons never take keyboard focus from the game. The deep links
    `?net=join&room=ZZ9TEST` (chip "Room ZZ9TEST") and `?net=host&room=ABC123&tx=bc` (panel open, password and link filled) work as before, and a `?bench=city` page has no online UI.
- **Room size**: 8 peers (`ROOM_MAX`, `src/lib/multiplayer/rooms.ts`); the relay answers 409 past it.
  The online entry's chip shows the relay's refusal ("Room full", "Host taken", …; `P2PRoom.error` →
  `NetStatus.relayError`) until a poll gets through, and the client's session `problem` the same way.
- **Join**: the client sends `hello` every 0.5 s (the first at once) until a host answers `assign`
  (its car index: the lowest free index ≥ 1; the host grows the field if needed) and makes its next
  snapshot a keyframe. The client adopts the snapshot's car count, each car's body style and class
  (`CrashEngine.matchCar`) and the host's realism, then follows its car; a pedal takes the wheel.
  Join mid-session works the same: the keyframe carries every wreck.
- **Who speaks for the room**: the first version-matched `assign` pins its sender as the host; with
  a relay roster it must be the peer tagged `host` (the relay freezes that tag and allows one per
  room). Snapshots, race, derby, reel and `hold` messages from any other peer are dropped. Decoding is
  checked: a snapshot that is truncated, has 0 or more than 32 cars, a non-finite clock or position,
  or a body style or class this build lacks is dropped whole, and the next one applies (the ring
  slot is cleared first, `lastSeq` only moves on success). A race state is applied only with laps
  1–99, at most 32 cars and a finite clock; a derby board at most 32 rows with finite clocks.
- **Leave**: a peer that leaves (or whose tab closes) drops off the transport roster; the host keeps
  its car for `SLOT_GRACE_MS` (10 s) after its last message, then frees it. A host that leaves frees
  every seat (`setSeats([])`), so a solo race or derby after it has no ghost players.
- **Link blips**: the host keeps a slot through the grace period, so a peer back within 10 s drives
  its car on. After `HOST_MISSED_MS` (2 s) without a word the online entry's chip, or on a screen without it the
  room notice, says so. Its cars are shown at rest once the newest snapshot is `INPUT_STALE_MS` (0.5 s) old. A client that hears nothing from its host for `HOST_LOST_MS` (3 s) forgets it, keeps its car, camera and seat, and sends `hello` again: the same host
  seats it in the same car (its slot, or the lowest free car once the slot lapsed), a restarted host
  seats it anew and the client takes that host's clock and sequence from scratch. A peer whose slot
  lapsed but who never noticed (it still hears the host) is re-seated by its next input. A public
  client with no host for 5 s of its own frame time searches again (another open room, else a fresh one).
  Measured (`.bench/net/blip2.mjs` in the main checkout, two pages over WebRTC on `vite dev`): B
  drives car 1 at 17.6 m/s, stops, then closes its `RTCPeerConnection` and holds the throttle. B
  reports "host lost" from 3.2 s; `P2PRoom`'s watchdog rebuilds the pair at ~7.4 s; the host's copy of
  car 1 passes 3 m/s under B's input 8.0 s after the close, the host's slot held throughout. Before,
  the host dropped the slot the moment the pair left "connected" and B, still holding car 1, never
  sent `hello` again: its input was ignored for good (`net-session.test.ts` reproduces both).
- **Hidden tabs**: a hidden tab draws no frames. A peer's input older than 0.5 s turns idle on the
  host, so a stalled or hidden guest's car coasts instead of holding full throttle; a guest whose tab
  hides also sends an idle input at once. A hidden host sends `hold` every second (browsers throttle
  hidden timers to 1 Hz, later 1/min); its guests show "host paused" and wait while it stays on the
  transport roster.
- **Host migration (spec only)**: the host already knows every client; the lowest remaining peer id
  becomes host. Its last snapshot gives poses, particles and parts but not the physics-only state
  above, so the new host re-arms each wreck from the snapshot (masses at `world = group · local`,
  velocities from the pose, `Sp` from `skinM` with the rotation removed) and accepts a visible
  hiccup. Exact migration needs those fields added to the keyframe (~1 KB more per crashed car).

### Relay hardening (`signaling.server.ts`; the repo and server are public)

- zod on every input: ids `[A-Za-z0-9_-]{1,64}`, the peer tag `[a-z]{0,12}` (the game sends only
  `host` / `client`, never a name), signal kind enum, payload ≤ 32 KB, POST body ≤ 40 KB.
- Peer tokens: a peer's first poll seats it and returns a random token; the relay stores only its
  SHA-256 (`migrations/0003_webrtc_peer_tokens.sql`). Every later poll, signal and leave must send
  the token in `x-rtc-token` (403 otherwise), so nobody can read another peer's inbox (its SDP and
  ICE), signal as it, retag it or remove it. The role tag is fixed when the peer joins, and a room
  holds one `host` (409 "host taken").
- Seats: a room has `ROOM_MAX` seats, unique per `(room, seat)`, and one insert takes the lowest
  free one, so joins that race can never overfill a room or push out a seated peer (409 "room
  full"). A peer that stops polling for 30 s loses its seat and joins afresh.
- Token buckets, in process (`src/lib/multiplayer/rate-limit.ts`; exact on the VPS's single node
  process, per instance on serverless), 429 past any of them:
  - per peer id, keyed by client IP + peer id: 10 req/s, burst 100. One peer polls every 0.4 s while
    connecting and posts an offer or answer plus a few ICE candidates per pair, ~30 requests in an
    8-peer handshake;
  - per client IP (`x-forwarded-for` first hop, which the VPS nginx overwrites; Vercel sets it; an
    IPv6 caller counts as its /64): a full room's worth, 80 req/s, burst 800, because friends share
    one NAT;
  - the public-room list: one peer's budget per IP. No bucket is shared across addresses (a former
    per-room bucket let one outsider rotating peer ids 429 a room's members).
  - The table holds 20 000 buckets and evicts the least recently used one when full (O(1)): minted
    keys can no longer lock every new caller out, and an evicted caller restarts from a full bucket.
- Phantom public rooms: each peer row keeps an address hash salted by a per-process secret
  (`0004_webrtc_peer_ip_tag.sql`). The list ranks rooms by distinct addresses, so one address padding
  its rooms with idle peers ranks like a lone host, and one address may host at most 2 live public
  rooms (429 "too many public rooms"). Before: one address's 7-peer rooms outranked every real room.
- Only a seated peer may signal another seated peer of its room (403). One sender may have at most
  60 live signals waiting for one peer (429), so no member can fill another's inbox.
- Peers expire 30 s after their last poll and signals after 60 s; joins and ~2 % of polls prune, so
  an empty room disappears within 30 s. Stored: a random peer id, its role tag and seat, a token
  hash, a salted address hash, SDP/ICE, nothing past those TTLs. Works on PGLite in one long-lived
  node process.
- Errors are logged by name only (driver messages can carry connection strings or hosts).
- Measured on `vite dev`: invalid room or tag → 400; ninth peer → 409; signal from a non-member →
  403. Eight pages from one IP (no `x-forwarded-for`: one shared address) pressing Public race:
  with the old per-IP-only limit (15/s, burst 60) 130 × 429, a split into two rooms and no full
  mesh; now one room, all 8 peers with 7 connected each in 4.9–6.1 s, ~30 requests per peer,
  0 × 429 (three runs). One peer id posting 400 leaves at once: 316 × 200, 84 × 429 (the dev
  server serialises requests at ~11/s, so most of the flood arrives slower than the burst drains).
  With peer tokens and seats (`signaling.test.ts` against PGLite): a tab without the token gets 403
  on poll, signal and leave and reads no signals; eight fake ids rushing a room of two at once seat
  6 and leave both members seated (before: all 8 seated and the host got 409). ReviewA's limiter
  probe (3 IPs at 80 req/s, a fresh peer and room per request, 70 s) refused the next new caller
  before and admits it now. Eight pages from one IP pressing Public race: one room, 7/7 connected
  in 4.9 s, 0 × 429, ~30 requests per peer; two-page public race over WebRTC: B lands in A's room
  and drives car 1.

## Lobby

From the moment a player hosts (public or private) or joins, until the host starts a game, everyone shares one free-drive scene on the Survival course (Havana until the host picks another, the National Mall: `setLobbyCourse`): their own cars on the course, proximity voice as in "Voice", no race rules, no hunters, no setup menu.

- **Built on the race director, not the fleet.** `RaceDirector.enter(false, true)` loads the course (`showLobby`) with no `RaceSession`; `RaceDirector.free` is the lobby flag. Race mode already carries peers' cars in the host's snapshots (`drive` applies each seat's remote input, the walls and props are the race's `courseHit`), and the Fleet scene has no Havana, so the lobby reuses that path and its course loading instead of a new scene id. The host's car is car 0, each peer's its roster car; cars stand abreast on the course's start anchor (`humanSlot`, as a hosted Survival run's humans). A guest adopts the lobby from the host's race message (`MSG.race` `gate` non-null) and seats its own car (`RaceDirector.seatLobby`).
- **Start gate.** The host's **Go** switch (session panel) calls `NetPlay.go()`: it starts the room's game and works once players (the host and the seated peers) ≥ `minPlayers` (and, for a campaign, once its playlist is not empty). `minPlayers` defaults to 2 (`DEFAULT_MIN_PLAYERS`: the host and one), the host sets it in the Host form and with the panel's stepper (`setMinPlayers`, 1 to `ROOM_MAX`), and it travels to every peer in `RaceNetState.gate = { min, kind, course, playlist }` (5 Hz and with every keyframe), so guests read "Waiting for N more players" and what Go starts. What Go starts: the game the host hosted as (Race, Campaign, Survival or Derby; a private room's host may switch it in the panel with `setLobbyKind`, a public room's is the one its name says), on the gate's `course` (a race: `setRaceCourse`, the race options' `trackId`; Survival: `setLobbyCourse`) or its `playlist` ("Campaign over the network"). The host cannot switch scenes from the HUD while the lobby is up.
- **Public rooms.** The countdown holds at `LOBBY_S` while the room is short of `minPlayers` and runs once it is not; with the minimum met the countdown stays as it was and Go starts it early; with the minimum at 1 a lone host starts at the end of the countdown. The relay tag reads `lobby.<course>` until the game starts.
- **Resettable.** In the lobby **R** (tap or hold; on foot it works only in the open world, held 1.5 s) puts a player's own car back at a Havana spawn, repaired and upright (in the open world on the road nearest to where he drives or stands instead, host or guest; a guest who has just joined starts at his spawn): the host's through the race director, a guest's by `INPUT_RESET` on the existing `MSG.input` flags, which the host handles in lobby phase (`NetGame.resetLobbyCar`) and whose repaired car is what the snapshots then carry. The host's **Reset scene** button (`NetPlay.resetScene` → `randomizeAndReset`) puts every car and every knocked prop back and bumps `clearGen`, which clears each guest's debris, dummies and fx; in the open world it repairs only the host's car and each driving guest's, near where they are, and stands every prop up whose spot is clear (`RaceField.mendAll`: not one in somebody's hands or on a hook, nor where a car, a body or a player on foot is); `clearGen` stays, so nobody is taken off his feet, and the city, its clock and its debris stay. Nothing survives Go: the game's start re-places and re-dresses every car and clears the scene.
- **Names.** `MSG.roster` entries carry each peer's cleaned name (`cleanName`, cleaned again on read; a player with no name is "Host" or "Player N"), so every peer's list reads `name · car N · ping`. Clicking a name mutes that peer for this listener (`Voice.setPeerMuted`; nothing is sent, the others still hear it); a muted name is struck through with a muted-speaker glyph and its button says what the next click does. The volume slider and mute button stay.
- **Wire.** NET 23: the roster entry's name, `INPUT_RESET` (input flag bit 16), the race message's `gate`. REPLAY is unchanged (a lobby is not recorded, no trajectory changed).
- **Not done:** the race setup menu's laps and AI count are not reachable from the lobby (Go starts with the options as last set); a private room's players return to the Fleet, not the lobby, when the host quits a game.

## Open World (kind `openworld`)

The city (`world/openworld`, course id `openworld`) is a scene (`#scene=openworld`, picker "Open World", solo) and a game kind. Both ride the race director's lobby free roam above: no session, countdown or hunters, a drivable car per seat on the course's start anchor.

- **Solo.** `applyScene("openworld")` turns race mode on in the lobby (`enter(false, true)`), moves it to the city's course (`showLobby`) and sets the scene id; leaving the scene leaves race mode as any other scene does. The crowd's seed is `sceneSeed` (`SEEDED_SCENES`), so `#scene=openworld&seed=…` is the same crowd.
- **Room.** A room hosted as `openworld` shows its lobby on the city's course (`NetPlay.showLobbyFor`, also when a private host switches the game in the lobby) and keeps it there: Go and a public room's countdown start nothing, `startGame` only shows the lobby again. `gate.course` and a public room's tag name `openworld`. A guest follows through the race message's `trackId` like any lobby. The lobby gate has no player count and no Go for it. The HUD flag `openworld` (host and guests alike) reads "the free roam is on the city's course".
- **Leaving the room** (Leave, or joining another): the player stays in the city, alone in it, and the scene is the solo open world (`NetGame.exitRace(true)` → `CrashEngine.keepCity`). Leaving the city itself stays its own action: picking another scene ends it as it ends the solo one.
  - *A guest* keeps the car he drives, the one he sits in as a passenger (its wheel is his then), or on foot the one he last drove. It becomes car 0, the solo player's own, and his machine simulates it from there: upright where it was, its damage and its forward speed kept. On foot he stands where he stood, what he carries still in his hands. Every other car goes: the players', and the host's traffic with its wrecks, in whose place his own traffic is stood on the streets round him.
  - *The people* are the ones he was among (`OpenWorldDirector.takeOver`): the crowd he followed runs the whole society from the host's seed and log, so it goes on as it is, at the same second, with its bodies, art and events. What only the machine that runs the cars has starts beside it: the traffic, the residents' drives, the patrol cars (the law is made again with them, so its foot cops are back on their beats, and a chase or an arrest in progress is over: a player in custody stands free where it got to) and an ambulance for the call the host's was out on. The city keeps the host's seed until the player's own scene seed changes. On a device of another population tier than the host's the crowd is made again at the device's own, from the same seed and log, and brought to the same second; an older city than five game days (`REBUILD_SECONDS`) he keeps at the host's size, since it would have to be lived through again in one go.
  - *A host* who closes his room keeps his city as it runs; his guests' cars are put away. Each guest, `RACE_GONE_MS` (3.5 s) after he last heard his race state, leaves the room too and keeps the city as above, as soon as the host is off the room's list (`NetTransport.isListed`); while he is on it only the link is down, and the guest waits as long as his seat is kept (`SLOT_GRACE_MS`, 10 s; a host whose browser died is waited for so long). Back after more than `CITY_STALE_MS` (2.5 s) he is sent the city again, as one who joins, and sees nobody until it has come: what he missed in it was told only 6 s ahead, and his own is planned 2 s ahead. When he does leave, one line over the game tells him for 8 s (`roomNoticeText`).
  - *Joining another room* afterwards takes that host's clock with its first `MSG.crowd` and his city with the `MSG.city` that answers it; one left before its host's city was heard gives a plain start at the player's own seed.
- **Voice** is the Lobby's: the roster maps each peer to its car and every peer reads `cars()[car]`, so range works in the city unchanged.
- **`MSG.crowd`** (13, `crowd-codec.ts`; reliable, host → every guest): type, seed u32, host clock f64 (the clock snapshots carry), crowd clock f64, event count u16, then per event kind u8, subject u16, time f64. Every message carries the whole event log (the newest `CROWD_EVENT_LOG_MAX` = 512), so a guest that misses one is whole at the next, and `hear` skips events it holds (what came before the 512 a late guest has from `MSG.city`). It goes with every keyframe (1 Hz, and right after a join) and at once when the host's log has a new event. It reads and writes through `NetGame.crowdLink()` (`CrowdLink`, `net-ports.ts`): the host sends the link's `seed`, `crowdTime()` and `eventLog()` (kind, subject, time triples; a view of the live log, read every host frame), a guest calls `hear(seed, hostTime, crowdTime, events)`. A `null` link (no crowd yet, or another game) sends nothing and drops what it hears. A guest's crowd time is `crowdTime` plus its estimate of the host clock minus `hostTime`.
- **`MSG.city`** (19, `city-wire.ts`; reliable, both ways): the host's city for a guest who joins late. A guest who hears a `MSG.crowd` of a city he has no crowd of asks once, with the bare type byte; the host answers with the city as it stands (`CrowdLink.packedCity`, [OPEN_WORLD.md](OPEN_WORLD.md#wire)), deflated and in `message-parts.ts` frames of 32 KiB: about 23, 45 and 77 KB for 60, 150 and 300 people. All who ask between two snapshots get the one packing, and a guest gets it at most once in 2 s. Whoever hosts answers, a guest who took over the city too. A guest who gets none, or one that is no good, works the city out from the event log after 4 s. He unpacks only what he asked for, one city at a time: a kilobyte can claim the whole megabyte a city may be, so without that a hostile host fills his memory. The reel's guest unpacks one at a time too.
- **`MSG.bodies`** (14, `body-codec.ts`, `body-wire.ts`; state channel, host → every guest, NET 66): a frame of the people the host decides about, sent with every second snapshot (`BODY_EVERY` 2: 15 Hz), always, empty or not, so a frame heard within `BODIES_SILENT_S` (1 s) is a fresh one and none means the link is down. Header 12 bytes (type 14, seq u16, host crowd time f64, record count u8, at most 40); a record is 20 bytes (kind u8: civilian, player, foot cop, medic; id u16; state u8: posture bits 0-1 stand, down, getUp, then roped 4, pinned 8, thrown 16, struck 32, pose 64, and on a player's record 8 reads staggered and 128 holds a first hook end; place i16x3 cm; velocity i16x3 cm/s; heading u8 in 2π/256; activity u8, clock and left in tenths of a second, 255 open ended), and a player's record has 8 bytes more (his arms word u16 and that spot i16x3 cm, as in `MSG.foot`) and, while its state says he holds a first hook end, 6 bytes more (that end's point i16x3 cm); then a cable count u8 (at most 6) with 22 bytes a cable (two ends of kind u8, id u16, point i16x3, then length u16 cm, strain u8 and the owner's car index u8, 255 for none), then a hidden count u8 (at most 24) with a u16 civilian each. A guest refuses a whole message with a bad length, count, kind, state bit, thing in hand (past `HELD_COUNT`), doing or crowd time. A body follows its record by one table, the first row that matches (target: the record's place moved by its velocity for the age, at most 0.25 s either way): target down and body up: knocked limp; down, body not up, over 3 m: every part shifted; down, not up, within 3 m: dragged at the target's velocity plus 10 per second of the gap, at most 28 m/s; on its feet, over 3 m: stood again at the target; on its feet, body not up: asked to get up; otherwise steered to the target (2.5 per metre of gap, at most 3.5 m/s). A cable of this machine on a body keeps its record from moving it.
- **`MSG.foot`** (15, `body-codec.ts`, `body-wire.ts`; state channel, guest → host, NET 67): the guest's player on foot, with every second input packet (15 Hz), 36 bytes (the last 3: what he does, below): type, seq u16, the guest's crowd seconds f64, a state byte (posture bits 0-1; bit 7 `left`: he is back in a car, sent three times), his torso i16x3 cm, velocity i16x3 cm/s, heading u8, his arms word u16 (what is in his hands, `HELD`, in the low byte; a 5-bit counter of shots, sips and throws that wraps in the high one) and a spot i16x3 cm: the far end of his latest shot; when a thing leaves his hand, where he set it down, or with the counter stepped his hand's place plus its velocity, or 10 m over his hand for one that just falls; when one comes into it, where it lay (`RemoteHands`). His walker is his own machine's: the host copies it into his player record (kind 1, id his car) and relays it in `MSG.bodies` to every guest, and tests it each simulation step against its cars and their popped wheels (`runDownBy`; a torn part's hit is his own machine's, which flies its own copy): a hit sets `struck` on his record for 1 s with the launch as its velocity (a wheel's: his own as he ran), and his machine knocks his walker once with it; a shot does the same. While the host's hook holds the host's body for him the record is `roped` and his machine knocks his walker if it stands and drags it to the record while it lies. A guest never throws its own walker for a car it draws, and every machine's crowd steps round every player on foot.
- **What a player on foot does** (`MSG.foot`, `MSG.bodies`, NET 80, `OpenWorldDoings`): `DOING` u8 (0 nothing, 1 on his way to a street seat or up from it, 2 on it, 3 petting an animal, 4 buying at a counter, 5 in a leap, 6 on a ladder, 7 in a cell, 8 in the hands of the police) and u16 at which (`citySeats` row, crowd row, place, or where he is in the leap: `Leap.word`). A guest's rides the end of `MSG.foot`; a player's record in `MSG.bodies` has the doing in its activity byte and the u16 after his arms only while he does something. The host refuses one whose target is not there or over 4 m from him, and gives a seat to the first who claims it: another's record says nothing. Each machine draws the rest itself. Bit 7 of the activity byte (`DID_HARM`) is the host's word that this player ran down, shot or knocked out somebody in the last minute, which his own machine cannot know of a guest: people he speaks to say so.
- **Cables** (`MSG.bodies`, NET 68, `openworld-cables.ts`): the host's hook's cables (at most 6) ride every frame after its records, 22 bytes each: two ends (kind u8: 0 a car with its index and a point in the car's frame, 1 a world point, 2 to 5 a person, 2 plus her kind, her id, no point), the length in centimetres, the strain (tension over strength) in 255ths, and since NET 71 the actor who fired it. A guest draws them with a tether set of its own (`RemoteCables`, never solved) and the tether's art: a person end where that guest draws her (its own player at his own walker), and a cable with an end on a person it draws nowhere is not drawn.
- **A guest's own hook, and blows on a player** (`MSG.bodies`, NET 71): a guest's fire, cut and reel are acts (`MSG.act` kinds 2 to 5) and the host holds every cable, so the guest's hook count is the frame's cables whose owner is his car (`OpenWorldDirector.hookCount`) and "one end held" is the `holds` bit of his own player record (`hookHeld`, set by the host from `TetherDirector.heldPoint`), both read from the frame last heard however old, so a stalled link leaves the host's last word on his HUD; the held end's point rides the same record (6 bytes, `hookHeldAt`), and his machine draws the hold marker and the cable to be made there. A punch from any player on another player is decided by the host (`PlayerBlows`): one that fells him sets `struck` on his record with the launch, a lighter one sets `staggered` for 0.3 s with the blow's bearing in the record's activity clock (a turn in 254 steps; his velocity stays his own, so every machine goes on drawing him where he runs), and his own machine knocks or staggers his walker once for each (`OpenWorldPlayers.obey`).
- **Pose records and the hidden list** (`MSG.bodies`, NET 69, `OpenWorldLaw.writePoses`, `OpenWorldMedics.writePoses`, `OpenWorldShared.poseRows`): a record with the `pose` state bit (64) is the pose of a person the host's law or ambulance moves, not a body: its place is the feet, its velocity is the facing times the level pace, and its activity and its clock and time left are the person's. The host writes one for the worker of City Works who is out on repairs (kind 0, her number), for every foot cop it shows (kind 2, id his number), for every civilian in the law's hands that is shown (kind 0, her index) and for every medic it shows (kind 3); civilians it draws nowhere (those held off the street, hidden in a car, thrown down) go in the hidden list, 2 bytes each. A guest with a fresh frame draws exactly those: its own law's cop and suspect poses are not computed, its civilian rows named by a record are written from it (the place moved by its velocity for the frame's age, at most 0.25 s, the stride walked by the pace), its cop and medic tables are written whole, and the hidden civilians are hidden. A guest with no fresh frame draws from its own crowd, law and medics.
- **Lying, getting up, thrown** (`MSG.bodies`, NET 70, `OpenWorldBodies.writeUnfree`, `OpenWorldShared.writeDummies`): every civilian's body of the host's that is struck, recovering or not on its feet is a civilian record with its posture; every person with a dummy the host holds (the table of dummies, `OpenWorldShared.threw`) is a record of her kind and id with posture down and the `thrown` bit. A guest follows each by section 2.6 of its rules: a dummy it has for her follows a thrown record (dragged by the follow table's rows 2 and 3); a thrown record with no dummy and no body, within 36 m of the eye and seen, has a dummy thrown for her lying at the host's place; a person with a dummy whose record in a fresh frame is not a thrown one has it removed; beyond 36 m or unseen she is drawn laid flat by the art. A guest with a fresh frame throws no ragdoll of its own for a knock (`throwStruck`, `throwTakedowns` skip their throws; the knock is still noted), and a cable end on a dummy names its person.
- **Look-at panel.** `CrashHudState.lookAt` (`{ title, lines }` or null) is what the engine's `lookAtText()` answers; `LookPanel` shows it in the scene panels' column and nothing while it is null.
- **Wire.** NET 43: `MSG.crowd` and the game kind. REPLAY is unchanged (the crowd is not a recorded trajectory).
- **The hook (weapon 0).** Every cable belongs to the actor (car index) who fired it (`TetherSet.owner`); reel (`TetherSet.setReel`, and each rope's own winch) and cut act on that actor's cables only, and the room holds `MAX_TETHERS` in all, the oldest going. The host owns every cable and decides what it holds: `TetherDirector.fireFor(actor, ray)`, `cutFor(actor)` and `reelFor(actor, on)` carry out a fire along a ray (eye and direction), a cut and the winch for one actor with the rules the host's own player has (the first surface the ray meets, who can be stood up and roped, the pin, the 80 m reach from the eye, the window rule for people behind shop glass), and the host's own player goes through the same functions; an actor who is not on foot does nothing, and an actor who stops being on foot lets go of a held first end but keeps his cables; they are cut once he has left the room (`TetherHost.actorHere`). Each actor has his own held first end. A guest on foot aims its own reticle from its own camera (a guest's `hookMet` meets people by the crowd mirror's poses) and sends acts through the `sendAct` port instead of acting: kind 2 hook fire (with the ray), 3 cut, 4 reel on, 5 reel off; it holds no cable of its own.

### Props off their spots

**`MSG.props`** (18, `props-link.ts`; reliable, host → every guest): which of the course's props are knocked off their spots, which posts lean, and where the bins and news boxes off their spots are. Type byte, the host's clock f64, the course's id, then the section a clip's keyframe holds (`writeCourseKey`: a bit a prop, and for each leaning post its index u16, its lean f32 x 2 and how far it was bent in all f32, at most 64), then `MovedProps` (`moved-props.ts`, NET 80): a count u8 (at most 64) and 20 bytes for each bin or box: its index u16, the car index of who holds it (254 at rest, 255 let go of), how often hands let go of it u8, its middle i16 x 3 (cm), its velocity i16 x 3 (cm/s), its turn u8 x 4; then what was mended (`Repairs`): a count u16 and 3 bytes for each prop that is down and has stood up again before or is taken away, its index u16 and a byte, the first bit "taken away" (drawn nowhere and in nobody's reach until it is mended), the others how often it stood up, mod 128. The host keeps the table of bins (`OpenWorldLoads`, `openworld-loads.ts`): a guest's `grab` and `letGo` acts are carried out when he is near enough with no wall between (a grab only on his feet, and no sooner than 0.25 s after his last), the first to ask has it, and it falls when its holder falls, is arrested, gets into a car or goes silent. Each machine puts a held one in that player's drawn hands, lets it fly once for each release (the thrower's own flew at once), and slides a copy that came to rest over 0.5 m from the host's to it in 0.4 s. It is the whole state, sent when a prop is knocked (by a car, a punch, a shot, or a hook's cable tied to it: `RaceField.hookProp`), leans or stands up again, or that table changes (`RaceField.propsSerial`), and with every keyframe for 10 s after the host took a guest's `hello` (its reliable channel can open late, and one who gave the host up after 3 s of silence dropped what he was told until he had his seat again). A guest holds it until his draw time reaches its clock (`PropsQueue`), so a post falls as the car drawn on his screen reaches it, and only on the course it names. A newly knocked prop flies from the nearest car drawn within 5 m, or topples where it stood when none is near; its flight is each machine's own. A prop that stands on the host and not here stands up here too, alone (`RaceField.mend`, the same on both; swinging up if that is news of the moment), and one that is down on both but has stood up in between, which its byte tells a guest who missed it, stands up and falls again from its spot (a lean missing from a full list of 64 means nothing). For whoever is on foot a mended prop is solid only once it has swung up and nobody is in its way (`PropBodies.harden`).

### Acts of a guest on foot

A guest on foot punches and shoots as the host's player does, and the host decides what each does to anyone it reaches.

- **`MSG.act`** (16, `act-codec.ts`; reliable, guest → host): 17 bytes (26 for a shot, a hook fire and a grab, which add the name below): type, seq u16, act kind u8 (`ACT`: 0 punch, 1 shot, 2 hook fire, 3 hook cut, 4 hook reel on, 5 hook reel off, 6 get in, 7 get out, 8 take a bin or news box, named by its placement, 9 let go of it, 10 what his hand did with a small thing), arg u8 (a shot's weapon slot, a get-in's car, a get-out's door, a let-go's way: 0 stood there, 1 thrown, 2 dropped; a hand's: 64 times `HAND`, 0 thrown or let fall, 1 stood at the eye's spot, 2 taken from it, plus the thing, `HELD`), eye i16 x 3 (cm), direction i16 x 3 (x 32767). A message of another length, type or an unknown kind is refused; a guest never packs a value that is not finite or whose eye does not fit. The guest sends through `NetPlay.sendAct` (`ActOutbox` numbers each act); the host's `ActInbox` maps the sender's peer to its car, drops an act whose number is not newer than that peer's last (a replay), and hands the rest to `NetGame.hearAct`.
- **What a hand did with a small thing** (`ACT.hand`, a cup, a can, food): the host carries it out from the act alone (`RemoteHands.hear`): it flies at the direction times the fastest that thing is thrown, goes down to the spot, or is taken from there, and the litter it becomes reaches every guest with the host's city. The thing must be one a hand holds, the spot within `HAND_REACH` (12 m: his arm, and a sprint as long as an act held up by a lost message is late) of where the host last saw him on foot, also once he is in his car, and a hand does no more than ten things a second, a second's worth of which may come at once. A thing thrown and taken up again, both heard at once, is taken when it has come to rest (`TAKE_WAIT_S`). His record then only says what his hand holds. A guest reads what the other players' hands did off their records, for the picture alone.
- **What a shot or a hook fire names** (`Named`, `NAMED`: nothing, civilian, foot cop with the ambulance's medics numbered on after the cops, player, car; 9 bytes after the act: kind u8, index u16, hit offset i16 x 3 in cm): the guest's own aim ray met a thing on his machine, which draws every person and car 0.22 to 0.32 s late (the interpolation delay 0.1 s, a 15 Hz foot message, 0.05 to 0.15 s of link), and a centred shot at a walker, a sprinter or a car would miss the place the host has it now. The guest fills the name from the cast he already makes (`OpenWorldActs.aimFromMuzzle` → `OpenWorldDirector.meet`, `NamedThings.name`; the host's own player and solo ask for none); the offset is from the thing's own origin as he draws it (a person's feet's ground, a car's origin in the car's frame). A target his camera saw round a wall his gun's tip cannot see past is not named, and his own tracer (the far end he tells the others) ends where the tip's line first meets anything on his machine. The host (`OpenWorldActs.namedPoint`, `NamedThings.place`) finds that thing where it stands now and how fast it moves; the point is accepted when the offset fits the thing (`namedFits`: a person 0.5 m round and 2.2 m tall; a car's 4 m sphere is only the guest's pre-filter, the host holds a car's offset to the car's own body box plus 0.3 m, see the refinements below), the thing is there and shown, and it lies no farther from the line the guest sent than it can have moved since the oldest honest view (`namedReach`: its own present speed times 0.5 s, plus, for a person or a car with a driver, half its top acceleration times 0.5 s squared, 12 m/s² for a person (`ACCEL_TO_RUN`) and 32 m/s² for a car (the hardest launch, 20.4, times the boost's 1.55), plus its size, 0.5 m for a person and 2.5 m for a car: a standing person's window is 2 m, a parked car's 2.5 m, a driven car's at 60 m/s 36.5 m). A shot is then aimed from its start at that point (`shootBy`'s `at`, within the gun's range and with no wall of a place between); a hook fire's line is turned to it (no wall between the camera's eye it is cast from and it: a camera over his shoulder sees round a corner his torso does not) and `sawPerson` is true for any named person. Otherwise, and when the act names nothing, the sent line is carried out as before. An unknown kind refuses the act; a name past what the wire holds is sent as nothing. A named prop or loose dummy is not carried: a standing prop does not move, and a loose dummy has no index both machines share.
- **Refinements to the name.** A named player's speed is the host's own sight of him (`OpenWorldPlayers.seenSpeedOf`: the ground between two of his records at least a quarter second apart on the host's wall clock, capped at twice `SPRINT_SPEED`), never the velocity he reports, so a guest drawn as a figure on the host, one that reports 0 while he runs, or one whose records arrive bunched or twice, keeps the window of a runner. A car's speed-gain term applies only when it has a driver (`carIsEmpty` false); a parked car's window is its size, 2.5 m. The host holds a named car's offset to the car's body box about the box's middle (x and z at the origin, y at the half height: `car-rig.ts` puts the origin on the ground under the body's middle; `frame.centre` is the centre of mass). A shot re-aimed at a named thing flies no farther than the distance to the point plus 0.5 m for a car and 0.35 m for a person (`Placed.slack`, the director's `shoot` range), so it hits the named thing or what stands before it, not what stands behind it.
- **`MSG.seats`** (17, `seats-codec.ts`; reliable, host → every guest): who sits where. Type byte, count byte, the count of cars the city's people have, then per seated actor three bytes (actor, car, seat = row x 2 + side; side 0 is the driver's), then per such car three bytes (car, then u16: twice the resident whose car it is, or twice the one who drives it about town plus one, or 8192 plus the one who got away from the police in it), then one notice byte: 0 for none, 1 no car there to take, 2 the car is too fast, 3 the door has no room, 4 carried out, 5 the driver has locked his doors, 6 he holds on to his wheel (the byte's high four bits then say how much of it the guest has, in fifteenths), 7 he stops to let his passenger out; then the number of the act the notice answers, u16 (NET 80; 0 with no notice). Sent on every change of the host's `SeatTable` and with every roster message, so a joining guest hears it; each get-in and get-out is answered to its guest alone, with the table as it then stands, the notice (a refusal shows as the on-foot refusal) and the act's number, and he takes only the answer to the ask he waits on (`OpenWorldSeats.heardAnswer`). A message of another length, type, a number out of range or a seat held twice is refused and the guest's table stays. The host answers `ACT.getIn` (arg = the car) and `ACT.getOut` (arg = the door he climbs out by: 1 the door at x sign +1, 2 the one at -1, `exitDoorArg`; the host swings that door, or refuses him with notice 3 when it has no room or is not one his seat may leave by, so the door he comes out of is the door that opens) through `OpenWorldActs.hear` and `OpenWorldSeats`; a guest changes nothing on his machine until this message arrives. A guest whose get-in is not answered in 3 s sends a get-out naming no door (`OpenWorldSeats.cancelIn`), so an answer that comes late cannot leave him seated in the table while he stands on foot (it does not free a wheel a reset of his gave him: `OpenWorldSeats.byReset`); one whose get-out is not answered in 3 s stays in his seat, and climbs out when the host's late answer has let him out (`OnFootRide.lateOut`). A get-out from a guest with no seat is answered as carried out.
- **When asks, resets and answers cross.** The input packet that carries a reset goes on the reliable channel, so the host hears it and the get-ins and get-outs in the order they were made (unreliable, a lost one left him in a car here that the host had him in no seat of). Every other order in which the two machines can end up apart ends the same way within a few seconds: a guest at the wheel who asks for a reset, or is thrown out, while he waits to be let out no longer waits for it (`OnFootRide.dropOut`); one whom his own machine put at a wheel takes the first seat the table then gives him, whichever car it is in (`atWheel`); one on foot whom the table keeps in a seat for a second gives it back with a get-out naming no door, and takes the wheel when the host leaves it to him (`shedSeat`: his reset crossed the news that he was thrown out, or the host met him anew after a blackout); one in a car the host has him in no seat of climbs out as soon as he asks, and tells the host which door (`askOut`), or by himself after three seconds (`unseated`); one whose seat is taken from him while he climbs in stands at the car's door (`OnFootDirector.seated`).
- **The host's dispatcher** is `OpenWorldActs.hear(actor, act)` (`engine-openworld-acts.ts`), one function per family, each taking the actor and each the path the host's own player goes through too. A refused act does nothing. `admit`: the actor is on foot (`actorPlace` true), the act's eye is within the family's reach of his torso (a punch and a get-in 4 m; the hook 40 m, the camera's whole boom, since it aims along the view's centre), and his acts of that kind run no more than the family's backlog ahead of its rate (a punch 0.6 s, a gun its own cooldown, the hook 0.2 s, each with a backlog of 0.5 s, since a late link delivers what he did one after the other at once; a get-in 0.9 of 0.5 s with none). A punch is thrown by `punchBy(actor, dirX, dirZ)` from the actor's own place; a shot by `shootBy(actor, aim, gun)` (`docs/ON_FOOT.md`, Guns: the line within `SHOT_RAY_REACH` of his torso, its start within `SHOT_ORIGIN_REACH` and no wall between); a hook fire by `TetherDirector.fireFor(actor, ray, sawPerson)` when its sight line passes within `HOOK_RAY_REACH` (4.1 m: the follow camera's pivot over his shoulder 1.18 m, its lag behind a sprint 0.84 m, the host's lead on him 1.75 m, 0.3 m of margin) of his torso and its eye is where a camera of his can be: behind him along the line, or no more than `HOOK_EYE_AHEAD` (2.6 m: his head plus a sprint's lag) ahead of his torso with no wall of a place between the two (an eye behind him is not wall-tested: a camera may stand over a roof) (`sawPerson`: the act names a person his own reticle lit, so the host may tie one), cut and reel by `cutFor` and `reelFor`; get in and out by `OpenWorldSeats`.
- **A shot's spread** is drawn on the host from a seeded stream per actor, so a replayed act cannot be tried again for a better one. **Where an actor stands** is the engine port `actorPlace(actor, out)` (`ActorPlace`: torso, heading, level velocity): this machine's own player from his walker; every other player as his machine last sent him (`MSG.foot`), moved to the host's clock (`OpenWorldDirector.playerPlace`, `OpenWorldPlayers.placeOf`). A ray cast for an actor passes that actor's own body on the host (`playerSlot`). **The law is told the actor** of every punch on a cop, shot, knock-out and hooked cop, so the chase is of the player who did it.
- **Walls and the host's view of a sprinter.** `placeOf` moves a guest's last record along its own velocity to the host's crowd clock (at most `BODY_EXTRAPOLATE_S`, 0.25 s), so the host's place for a sprinting guest leads where his record put him; measured over the slowed room link (`engine-openworld-room-aim.test.ts`: a guest sprinting out through an office's street door at 7 m/s, turning along the sidewalk 0.05 or 1 m out and firing 0.1, 0.2 or 0.3 s later), the host's view stands past the face and a shot's wall test (`shootBy`: torso to the shot's start) passes every time, so no allowance for the host's lag is made, and a guest standing still inside the face is still refused. A hook fire's eye is wall-tested from his torso only when it is ahead of him (`hearHookFire`): a hook has no end at the actor (`TetherDirector.attachFree`: the cable joins what the ray met), its range runs from the eye (`aimFrom`: `_origin`), and what the ray meets is walled from the eye by the drawn meshes and, for a person, by the first footprint the ray enters (`SightCaster.remote`, `OpenWorldDirector.hookMet`); an eye behind him may be anywhere within the camera's 40 m on a line near him, so a test from his torso to it would stop a camera over a roof and nothing a modified client could do. A hook fire whose act says his reticle lit a person but meets none on the host (no body can be stood for a civilian: the pool is full) is a miss (`TetherDirector.fireFor`): nothing is held, so his cable does not tie the wall behind her; the host's own player's reticle never lights her and his fire holds the surface.
- **Wire.** NET 71: `MSG.act`, `MSG.seats`, the cable's owner and the player record's `staggered` and `holds` bits (`MSG.bodies`), the log's `footChase` and `footArrest`. NET 72: a shot's and a hook fire's name in `MSG.act`, the get-out act's door, a player's arms word, shot's far end and held hook end in `MSG.bodies` and `MSG.foot`, and the open world's start places. Sizes: an act is 17 bytes, 26 for a shot and a hook fire; a seat table 3 bytes and 3 for each seated player; a player's record 28 bytes (34 while he holds a first hook end, 2 more while he does something) and `MSG.foot` 36; the largest frame of people 12 + 40 x 20 + 1 + 6 x 22 + 1 + 24 x 2 = 994 bytes plus 16 for each of up to 8 players, 1,122 bytes, far under the 16 KB a data channel message may be without interleaving (RFC 8831).

### Rows on a bad link

A link between two pages on one PC is never late and loses nothing, so what a bad one does is shown in rows. The rows' network
(`net-hub.test-util.ts`) can be made late, lossy, doubling and silent by draws from a seed (`Hub.impair`, `Hub.silence`): the state
channel's messages are then late, lost, doubled and out of order, the reliable channel's are late and in order, one that was lost
holding back those behind it, as on WebRTC. `BadRoom` (`engine/bad-link.test-util.ts`) is a host and a guest of the open world on such
a link with their own cities, seat tables, bins, hooks and hands; `engine-openworld-bad-link.test.ts` has the guest sit down, throw a bin,
tie cables, litter and take a car on a good (40 ms), a poor (120 to 160 ms, 5 % lost) and an awful link (250 to 330 ms, 15 % lost,
silent for a second), waits ten quiet seconds and compares the two machines (`BadRoom.differences`). A new act a guest asks the host for
goes into that script.

## Voice

Opt-in proximity voice on the same WebRTC mesh (`src/game/net/voice.ts` `Voice`, `NetPlay.voice`); no new dependency, browser built-ins only.

- **Media on the existing pairs.** The dialer adds one `sendrecv` audio transceiver before its first offer; the answerer takes the transceiver the offer made and sets it `sendrecv` before the answer (`P2PRoom.connectTo`, `adoptOfferedAudio`). Opting in only attaches the microphone track to each pair with `sender.replaceTrack`; leaving range, muting or leaving voice uses `replaceTrack(null)`. No renegotiation, and a pair rebuilt by the watchdog is given its track again on the next frame (`P2PRoom.setAudioTrack` is idempotent).
- **Who is where.** The host sends `MSG.roster` (`roster-codec.ts`: the peer id → car table, host included) reliably when a seat changes and with every keyframe (a guest's reliable channel can open after its seat is assigned, and a lost send heals within a second). A guest maps each remote stream to a car and reads `engine.live()[car].group.position` every frame; the listener is its own car. A peer the roster does not list is out of range.
- **Range (owner 10-10): strong within 12 m, fading linearly, no voice past 30 m** (`kernel/voice-range.ts`, one place for the three numbers). The receive gain is `voiceGain(distance)` on a `GainNode` per peer (times the player's own volume), moved with `setTargetAtTime`; the same distance gates the send: past 30 m a peer's sender gets `replaceTrack(null)`, so no audio leaves the browser for a player out of range, and sending resumes at 29 m (a one-metre band against flicker). Measured in Chromium 149 (a linear `PannerNode`, ref 12, max 30): gain 1.00 / 1.00 / 0.56 / 0.06 / 0 at 5 / 12 / 20 / 29 / 35 m. The in-game geometry (walls between cars) is not used: distance only.
- **Playing.** Each peer's stream goes `MediaStreamAudioSourceNode` → `GainNode` → one `MediaStreamAudioDestinationNode` → one `<audio>` element, whose `setSinkId` picks the output device. Every remote stream is also attached to a muted `<audio>` element: Chromium delivers a remote WebRTC stream to Web Audio only then (Firefox does not need it). Output choice is shown only where `HTMLMediaElement.setSinkId` exists (not Chrome Android).
- **Shared with the city.** Each speaker is a `HeardVoice` (`kernel/voice-ear.ts`): a gain that follows `volume × voiceGain(distance)`, in whatever `AudioContext` it is given. The open world's people who speak use the same one in the game's own context, on the World slider and the device the game plays on, with no room and no microphone; voice chat keeps its own context and its chosen output device.
- **Capturing.** `getUserMedia` runs only on the opt-in click (`Voice.start`), with echo cancellation, noise suppression and auto gain on; the input device is an `ideal` constraint, so a stale remembered device falls back to the default. The microphone is released on leaving voice or the room. The pickers (`enumerateDevices`, refreshed on `devicechange`) and the choice (`useStoredString`) live in the settings' Audio section; the online panel holds the opt-in, mute, each peer's volume and mute (labelled by name; clicking a name in the list mutes it too, see "Lobby") and speaking indicators (an `AnalyserNode`'s RMS, read 10 times a second).
- **Needs a secure page.** `navigator.mediaDevices` exists only on https (and localhost): over plain http (a LAN preview by IP) the panel says so and offers no opt-in.
- **Not done:** stereo placement of a voice (needs a listener heading), voice for a room on the BroadcastChannel transport, telling peers who has not opted in (their browser receives the audio of in-range speakers and plays none of it).
- **Browser check** (two Chromium contexts, fake microphone, the production build, a real `/api/rtc` relay): cars placed 10 / 20 / 35 m apart by the host; both sides measure the output's RMS and read the audio sender's track. Heard at 10 m, the linear share of that at 20 m, silent with both senders `null` at 35 m, heard again back at 10 m.

## Race mode

Race multiplayer runs through race mode's controller slots (`SlotKind = "player" | "ai" | "remote"`)
and the deterministic `RaceSession` (agreed with RaceLead):

- Host: `RaceDirector.setSeats(peerCars)` makes peers `remote` slots in the next field, each under
  the name its hello carried ("Player N" without one); the host's own car carries its player's name
  (`RaceDirector.playerName`, from the race setup). The AI fills the rest. Each input packet goes to `setRemoteInput(car, input)` (a
  seat with no input yet holds still on the grid, never AI-driven); an input's respawn bit calls
  `requestRespawn(car)` (the host's own menu or spectating never blocks a peer's request).
- Host → clients: the `RaceSnapshot` JSON (or, between races, the lobby countdown and course) as a `MSG.race` frame
  (`NET_VERSION` 27). The cars ride as a shape header (`{ cols, rows }`: the record's key names once, each car a row of values) and
  every fraction is kept to the millimetre (`RACE_PRECISION`). The host looks at the state every 6th snapshot (5 Hz) and sends it
  when it differs from the last one sent by anything but what changes every tick of a race (`raceKey`: the clock, each car's
  progress, position, road hint, wrong-way and draft seconds, the police hold's seconds; the hold's and the draft's start and end
  are in the key), and with every keyframe (1 Hz, the keepalive that also heals a lost datagram). A client runs what it left out
  on between messages (`RaceDirector.advanceClock`, each frame the host is not paused, not once the race is over): the race clock
  (so the start lights, the lap time and the respawn countdown are smooth), the police bust hold at one second a second from the
  value it started at, and each racing car's progress (the distance bar) at the rate it grew between the last two messages (capped
  at `MAX_PROGRESS_RATE`); the next message sets all three, so the bar is off by the speed change of a second at worst. Measured per
  guest over a whole 1-lap oval race, grid to results (`race-net.test.ts`): 4 cars 11.3 kB/s -> 1.7 kB/s, 8 cars 21.1 kB/s ->
  3.8 kB/s (before: every 5 Hz offer as an array of objects, 2.3-4.2 kB each).
- Client: `applySnapshot(snap, self)` restores the session and rebuilds the entrants: its own car
  becomes `player`, the host's `remote`, and every car keeps the host's name for it (cleaned again,
  untrusted), so each side shows the other's chosen name; a new race seats it in drive mode, a peer not in the
  field (joined mid-race) spectates the leader until the next race. Clients never step the session,
  and only viewing commands reach the director (start, pause, end, options are the host's).
  Cars still come from the 30 Hz pose/wreck snapshots, as in Fleet.
- Measured (`.bench/net/race2.mjs`, two pages over WebRTC, oval, 1 lap, 3 AI): B lands in A's public
  room as car 1, the lobby ends, B's input drives car 1 on the host (168 m covered). The standings
  (order and laps of all 4 cars) agree on both pages in 21/21 samples every 2 s, and the final results
  are identical (place, laps, status).

## Co-op (race, Survival, campaign)

The humans of a room (cars no AI drives: the host's and every seated peer's) are one team against the AI and the police. The host decides
everything; `RaceSession.team()` reads the team's state from the session on the host and from the snapshot it restores on a guest, so the
two agree. With one human there is no team (`RaceHud.team` is null) and every rule is as it was.

- **Race:** each player keeps its own place. The team's place is the best human place; the team won when a human finished first.
  Nobody has to finish: the finish and DNF rules end the race as ever.
- **Survival:** a private room's host picks Survival as the lobby's game and its course in the panel (`setLobbyCourse`: the lobby moves to that course on every peer, through the lobby message's `trackId`), and every peer seated at that moment starts the run there (`setSeats` before
  `enter`), abreast on the start anchor (`humanSlot`). A guest that joins after the pick, or mid-run, loads the course from the same `trackId`. Each cop hunts the nearest human still free (`HunterBrain`), each human is
  busted or wrecked by the per-car rules, a fallen human spectates, and the run ends when none is free: its time is the team's.
  The pack scales with the humans (`HUNT.perHuman`, [`SURVIVAL.md`](SURVIVAL.md)). A peer who joins mid-run spectates; Retry seats the peers
  the room has now.
- **Campaign:** the host owns the one `Campaign`; its table rides the race snapshot (`campaign`, `standings`: a guest follows the
  host's standings screen). The round counts, and the table moves on, when the event's team result is a win; otherwise Next
  replays the round with nothing scored. The field is the peers seated when the campaign starts: a later peer spectates, and
  joins with the next campaign. Progress is in the host's memory only, as before. The playlist is the host's pick (`RaceOptions.campaign`;
  in a room the Host form's or the lobby's playlist, started by Go and moved on between rounds: "Campaign over the network" above); guests follow it through `campaign.tracks` in the same snapshot, so no new wire for the table.
- **Wire:** no new message and no new type byte. `MSG.race`'s JSON snapshot gained `survival` (`{ bustTime }`, null in a race), `pack`
  (`{ cops, wrecked }`, Survival, host-filled), `campaign` (the table or null) and `standings`. `codec.ts` validates them (`RACE_SNAP`,
  `CAMPAIGN_SNAP`: bounded arrays, every campaign entry has its row); a guest enters Survival when the snapshot says so
  (`NetGame.enterRace(survival)`).
- **Host leaves:** no migration. A guest that hears no race or derby message for `RACE_GONE_MS` (3.5 s: past two lost keyframes, the race state's slowest rate) leaves race mode (Survival and campaign with
  it) and is back in the fleet; the event ends with the host. A host heard again after `HOST_QUIET_MS` (1 s) or more of silence gets at least `HOST_BACK_MS` (1.5 s) to send his next race state first, since his snapshots are back before it. In the open world, when the host is gone (closed; crashed or cut off for `SLOT_GRACE_MS`: nothing at all heard from it, not only out of the city), the guest leaves the room instead and
  the city goes on as his ("Leaving the room" above): he is out of the room for good, so a host who comes back finds him only when he joins again.

## Derby mode

Derby multiplayer runs through the same controller-slot path as race (agreed with DerbyAI2):

- **Seats (host):** `NetGame.setSeats(peerCars → names)` stores the peers' cars and names. When a match begins,
  `spawnDerby` grows the field to hold them, seats them (`derbySeated`, under their hello names) and bumps
  the round. The AI loop in `fixedStep` skips `i === driven || derbySeated.has(i)`, and `net.drive`
  applies a peer's input only to a seated car the match has not counted out (`remoteDrivable`). A
  peer who leaves mid-match hands its car back to the AI. A peer who joins mid-match is not added
  to the running field: it watches until the next match.
- **Arena:** one fixed arena (`DERBY_RADIUS`) for every field; the message still carries the radius (the constant), and the
  client draws the same arena without scaling it.
- **Match state (host → clients):** `MSG.derby` (`writeDerby` / `readDerby` in `codec.ts`) every 6th
  snapshot (5 Hz) and with each keyframe: 22 bytes plus 9 + name length per car (110–120 bytes for the
  6-car smoke field, computed from the layout). It carries:
  - round, active, match time, winner hold, radius;
  - the seats bitmask;
  - winner id, winner name and how it was decided;
  - the public lobby countdown;
  - each board row: id, name, score, hits, disables, alive, out, count-out clock (0.1 s).
- **Client:** never steps `DerbyMatch`. It copies the state onto its own match (board, result,
  clock), labelling its row "You" and the host's car "Host". A new round puts it in drive mode in its
  seat, or spectating if the host did not seat it. The cars themselves come from the 30 Hz
  pose/wreck snapshots, as in Fleet.
- **Public derby:** hosted as a public Derby from the Host tab, listed as `pub-derby-…` rooms
  (`?list=public&kind=derby`). The lone host waits `LOBBY_S` = 15 s with a 6-car field
  parked and no match, then the match starts with peers seated and AI in the other seats. A decided
  match is followed by the next one (engine loop at 4.4 s, or 12 s after the result at the latest).
- **Measured** (`.bench/net/derby2.mjs`, two pages over WebRTC): B lands in A's public derby as
  car 1, spectates the lobby, and is seated in drive mode when the match starts. Every 2 s, B's board
  was compared with A's taken 0.4 s before or after (B renders up to ~0.3 s behind); per car the
  score, alive, out and the standings order agreed in 93/93 samples over the 197 s match. Both pages
  report the same winner (car 4, decided at the time limit). B held W and weaved; its car moved up
  to 11 m from its spawn on the host. Unit test: `net.test.ts` "given a derby match played on the host and sent to clients as derby state" round-trips a
  running board, a decided match and a lobby through the codec.

## State APIs

Additive, allocation-free, at the end of each class; the caller preallocates the buffers.

`StreamedDeformation`:
```ts
interface DeformNetState {
  local; skinPos; skinXf; sensor; impact; crush; crushBaked: Float32Array;
  popped: number; skinPopped: number; flags: number; engineTravel: number; killTravel: number;
}
netSizes(): { masses: number; clusters: number; sensors: number }
readNetState(out: DeformNetState): void   // skin inputs from the last bake, current particles
writeNetState(src: DeformNetState, group: THREE.Object3D, geometry: THREE.BufferGeometry): void
```
`bakeLocalSkin` now runs in both modes (lattice copies only the particle positions) and keeps the
bake's `skinM`, impact, wrinkle, popped hubs and flags for `readNetState`.

`DeformableCar`:
```ts
interface PartNetState { flags: Uint8Array; hinge: Float32Array; pose: Float32Array; lamps: number; glass: number }
partNetSizes(): { parts: number; lamps: number; glass: number }
readPartNetState(out: PartNetState): void
writeNetState(deform: DeformNetState, parts: PartNetState): void // reparent without launch, FX or glass burst
netFrame(dt: number): void                                       // wheels, as afterContacts does
```
`CrashEngine`: `net` (`NetPlay`: `host(room, tx)`, `join(room, tx)`, `leave()`, `status()`),
`matchCar(i, style, cls)`; `fixedStep` calls `net.drive` after the local seat, `tickInner` skips
the fixed steps and `updateSkin` on a client and calls `net.frame` after them.
`P2PRoom`: `sendBinary(data, peerId?)` and `onBinary` (raw frames on the unreliable channel).

Loose wheels: `PartNetState.wheelLoose` (bit per wheel) and `wheels` (world pose per loose wheel)
ride in the wreck section; a client's `netFrame` never throws a wheel itself (`nudgeWheels(dt,
false)`). Clients never step contacts, so `partContactPair` never runs on net cars.

Fleet disc edge (EdgeFall): a car whose lowest point (its box's lowest corner, `carFellOffRim`) is 10 mm under the disc's top
over no floor is vaporized at once (owner 2026-10-25: the camera lingered on cars falling 20 m); the host no longer sends a
falling fake (`falling` stays in the wire for clips recorded before). A change
of `vaporized` calls `CrashEngine.setVaporized`, so each page plays the smoke burst itself. The host
brings back its own driven car and every network peer's car (`NetPlay.remoteCar`) 2 s after it
vaporizes. Measured before the rule (`.bench/net/edge2.mjs`, two pages over WebRTC, a fall to 2 m as a frozen fake and to 20 m before vaporizing): the host launched car 0 (its own)
and car 1 (B's) off opposite rims while B watched car 0. B saw each car fall at 2.0 s, vaporize at
3.6 s and come back at 5.6 s, 0.10–0.11 s after the host (1.9, 3.5, 5.5 s). On B, the falling car
shrank to scale 0.23 before it vanished.

## Prototype status (2026-10-01)

Code: `src/game/net/` (`transport.ts` `NetTransport` + `BroadcastTransport`, `rtc-transport.ts`,
`codec.ts`, `net-play.ts`, `net-ports.ts` (the engine as netplay sees it), `net-view.ts` (a client
draws the snapshot ring), `voice.ts` + `roster-codec.ts` (proximity voice, below; its range and its listener's half are `kernel/voice-range.ts` and `kernel/voice-ear.ts`), `crowd-codec.ts` (the open world's crowd message),
`net.test.ts`, `net-session.test.ts`, `race-net.test.ts`, `roster-codec.test.ts`, `crowd-codec.test.ts`, `openworld-room.test.ts`),
`src/components/online-entry.tsx` (+ `play-online.tsx`, `online-host.tsx`, `online-join.tsx`, `game-options.tsx`, `online-session.tsx`, `lobby-gate.tsx`, `auto-next.tsx`, `online-slot.ts`, `voice-panel.tsx`), `src/routes/api/rtc.ts` +
`src/lib/multiplayer/signaling.server.ts` (the kit's reference relay).

Unit tests (`net.test.ts`): codec round trip within each quantization step, i16 clamping, input
round trip; a host car crashed into the wall (shape and lattice) replicated through the wire onto a
fresh car matches its skin within 2 mm, hulls within 1 mm, identical part/lamp/glass states and
graded damage; a client torn up by an earlier crash re-attaches its parts for the host's next wreck;
the codec refuses values a host never sends. `net-session.test.ts` runs a host and a guest `NetPlay`
through an in-memory room on a fake clock: blips, lapsed slots, a restarted host, rogue and broken
messages, another build, stale input, hidden tabs, and a public room whose host leaves.

Smoke (`.bench/net/smoke.mjs` in the main checkout, two pages on `vite dev`, Fleet, host's car 0 a
muscle car, realism 0.6, auto-loop off, cars parked): B holds W; A sees B's car move within
100–700 ms and drive into A's car. After the wrecks settle, A vs B:

| Transport | Car | Particles max | 50 skin vertices max | Hull corners max | Parts, lamps, glass |
|---|---|---|---|---|---|
| BroadcastChannel | 0 / 1 | 0.37 / 0.41 mm | 0.30 / 0.29 mm | 0.11 / 0.28 mm | identical |
| WebRTC (two browser contexts, `/api/rtc` on PGLite) | 0 / 1 | 0.38 / 0.35 mm | 0.25 / 0.19 mm | 0.06 / 0.09 mm | identical |

Bodies (coupe, hatchback) and kill travel (0.340 / 0.310 m at realism 0.6) matched on both pages.
Measured payload, 2 cars: steady 1.96–2.07 KB/s at 28–30 Hz (estimate 70 B × 30 = 2.1 KB/s); both
cars crushing peaked at 42.3 KB/s (estimate 2.1 + 2 × 19.8 = 41.7 KB/s). Over WebRTC the host page
ran ~16 fps early on, so it sent 16–18 Hz (1.1–1.2 KB/s), peak 29.5 KB/s.

Known gaps: no client prediction; host migration is spec only; a peer that closes its tab keeps its
car (idle) for the 10 s grace period. Scene actions (play, reset, scenes, props,
car count, class) are no-ops on a client, and the pad's race pause goes through the client allowlist;
a client leaving the host's race or derby gets the fleet reset (disc ground, poles, props).
