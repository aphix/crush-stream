import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY } from "./civilian-activity.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { tickAt } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FIGHT_BACK_TICKS, FIGHT_TICKS, HOURS_PER_GAME_DAY, NEED, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { PACE, sendAlong, streetEdge, waitAtKerb } from "./civilian-crowd-contact.test-util.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import { buildFixtureMap, placeNamed } from "./civilian-graph.test-util.ts";
import { sendResidentTo } from "./civilian-plan.ts";
import { stateDigest } from "./civilian-run.test-util.ts";
import { knockoutBlow } from "./society-activity.ts";
import { stageResident } from "./society.test-util.ts";

const map = buildFixtureMap();
const HOME = placeNamed(map, "Rowhome A1-1");
const BODEGA = placeNamed(map, PLACE_NAMES.bodega);
const LANE = streetEdge(map, 24);
const CROSSING = streetEdge(map, 1, true);
/** A power of two, so the clock sums exactly. */
const FRAME = 1 / 16;
/** The farthest (m) anyone may be drawn from where she was a frame before: just under 5 m/s, a run. */
const STRIDE = 0.3;
const EAST = WALKER_BEARING_STEPS / 4;
/** Crowd second everybody is staged at. */
const STAGED = 1;

/** Two people, `first` the lower id, staged in a crowd, and the crowd second at which they are set on each other; `comeBack`: the seconds from the fight's start to its first blow, for whoever walked on. */
type Meeting = { raiseAt: number; comeBack: number; stage: (crowd: CivilianCrowd, first: number, second: number) => void; raise: (crowd: CivilianCrowd, first: number, second: number) => void };
type Ending = "time" | "knock-out" | "arrest";

const eachOther: Meeting["raise"] = (crowd, first, second) => crowd.raisePair(EVENT_KIND.fight, first, second);
const COME_BACK = FIGHT_BACK_TICKS / DECISION_HZ;

const talkingAtADoor: Meeting = {
  raiseAt: 2,
  comeBack: 0,
  stage: (crowd, first, second) => {
    for (const person of [first, second]) stageResident(crowd.state, person, { place: HOME, tick: tickAt(STAGED), nextDecision: 4000, purpose: PURPOSE.stoopTalk });
  },
  raise: eachOther,
};

const waitingAtAKerb: Meeting = {
  raiseAt: 2,
  comeBack: COME_BACK,
  stage: (crowd, first, second) => {
    for (const person of [first, second]) {
      stageResident(crowd.state, person, { place: HOME, tick: tickAt(STAGED) });
      waitAtKerb(crowd, person, CROSSING, 60);
    }
  },
  raise: eachOther,
};

const passingInTheStreet: Meeting = {
  raiseAt: Math.round(LANE.length / 2 / PACE),
  comeBack: COME_BACK,
  stage: (crowd, first, second) => {
    for (const person of [first, second]) stageResident(crowd.state, person, { place: HOME, tick: tickAt(STAGED) });
    sendAlong(crowd, first, LANE, LANE.from, LANE.to);
    sendAlong(crowd, second, LANE, LANE.to, LANE.from);
  },
  raise: eachOther,
};

const passingADoor: Meeting = {
  raiseAt: 2,
  comeBack: COME_BACK,
  stage: (crowd, first, second) => {
    talkingAtADoor.stage(crowd, first, second);
    sendResidentTo(crowd.state, second, tickAt(STAGED), BODEGA, NEED.food, 400);
  },
  raise: eachOther,
};

const shovedByThePlayer: Meeting = {
  ...passingInTheStreet,
  raise: (crowd, first) => {
    const log = crowd["log"];
    log.logHostEvent(EVENT_KIND.fight, first, crowd.crowdSeconds);
    log.logHostEvent(EVENT_KIND.walker, EAST, crowd.crowdSeconds);
    log.postBatch();
  },
};

/** The lower id of two generated residents whose fight taken up at tick `fightTick` ends in a knock-out, or (`false`) does not. */
function firstOfPair(crowd: CivilianCrowd, fightTick: number, knockout: boolean): number {
  let first = crowd.state.cast.length;
  while (knockoutBlow(crowd.state.seed, first + 1, fightTick) > 0 !== knockout) first += 2;
  return first;
}

/** Follows `person` of `crowd`: the frames that show her, and the greatest distance (m) she is drawn from where she was in the frame before. */
class Track {
  widest = 0;
  frames = 0;
  private x = NaN;
  private z = NaN;
  private readonly crowd: CivilianCrowd;
  private readonly person: number;

  constructor(crowd: CivilianCrowd, person: number) {
    this.crowd = crowd;
    this.person = person;
  }

  look(): void {
    const { shown, x, z } = this.crowd.poses;
    const there = shown[this.person] === 1;
    if (there && !Number.isNaN(this.x)) this.widest = Math.max(this.widest, hypot2(x[this.person]! - this.x, z[this.person]! - this.z));
    this.x = there ? x[this.person]! : NaN;
    this.z = there ? z[this.person]! : NaN;
    if (there) this.frames++;
  }
}

/** The host's crowd and a guest's live through `meeting` and five seconds past its fight's end, frame by frame; a third peer hears the whole log only then. */
function live(meeting: Meeting, ending: Ending) {
  const host = newCrowd(map);
  const guest = newCrowd(map);
  const late = newCrowd(map);
  const begins = meeting.raiseAt + EVENT_LEAD_TICKS / DECISION_HZ;
  const over = begins + meeting.comeBack + FIGHT_TICKS / DECISION_HZ;
  const first = firstOfPair(host, tickAt(begins), ending === "knock-out");
  const second = first + 1;
  for (const crowd of [host, guest, late]) {
    crowd.step(STAGED, [], crowd === host);
    meeting.stage(crowd, first, second);
  }
  const tracks = [host, guest].flatMap((crowd) => [new Track(crowd, first), new Track(crowd, second)]);
  let swings = 0;
  let onward = 0;
  for (let seconds = STAGED + FRAME; seconds <= over + 5; seconds += FRAME) {
    host.step(seconds, [], true);
    if (seconds === meeting.raiseAt) meeting.raise(host, first, second);
    // The other is let go `EVENT_LEAD_TICKS` after it, with a second of the fight's time to go.
    if (ending === "arrest" && seconds === begins + meeting.comeBack + 1) host.raiseEvent(EVENT_KIND.bust, second);
    guest.hear(host.eventLog());
    guest.step(seconds, [], false);
    for (const track of tracks) track.look();
    if (guest.poses.activity[first] === ACTIVITY.swing) swings++;
    const along = guest.poses.x[first]! * LANE.dirX + guest.poses.z[first]! * LANE.dirZ;
    if (seconds === over) onward -= along;
    if (seconds === over + 5) onward += along;
  }
  late.hear(host.eventLog());
  late.step(over + 5, [], false);
  return { widest: Math.max(...tracks.map((track) => track.widest)), frames: Math.min(...tracks.map((track) => track.frames)), swings, onward, secondShown: guest.poses.shown[second]!, digests: [host, guest, late].map((crowd) => stateDigest(crowd.state)) };
}

describe("given someone on her way to a shop for a short stay who comes back for a fight that lasts longer than the stay", () => {
  // mutation: sed -i 's/ + Math.min(stay, SHORTEST_STAY));/);/' src/game/ai/civilians/society-reactions.ts
  it("when she gets there late, then she still has the whole of her stay, and in a longer one at least half a minute, and where the shop has shut meanwhile none: nobody is drawn through a room in half a second, nor into a shut shop", () => {
    for (const { planned, least, shuts } of [{ planned: 20, least: 20, shuts: false }, { planned: 60, least: 60, shuts: false }, { planned: 90, least: 60, shuts: false }, { planned: 90, least: 0, shuts: true }]) {
      const crowd = newCrowd(map);
      const first = firstOfPair(crowd, tickAt(passingADoor.raiseAt + EVENT_LEAD_TICKS / DECISION_HZ), false);
      const row = (first + 1) * RESIDENT_INT_STRIDE;
      const { ints } = crowd.state;
      crowd.step(STAGED, [], true);
      talkingAtADoor.stage(crowd, first, first + 1);
      sendResidentTo(crowd.state, first + 1, tickAt(STAGED), BODEGA, NEED.food, planned);
      expect([ints[row + RESIDENT_INT.home], ints[row + RESIDENT_INT.work]], "control: she is a customer there").not.toContain(BODEGA);
      const arrived = ints[row + RESIDENT_INT.arriveTick]!;
      const hours = crowd.state.venues.hourWeight.subarray(BODEGA * HOURS_PER_GAME_DAY, (BODEGA + 1) * HOURS_PER_GAME_DAY);
      const wereOpen = hours.slice();
      hours.fill(shuts ? 0 : 1);
      for (let seconds = STAGED + FRAME; seconds <= passingADoor.raiseAt + 60; seconds += FRAME) {
        crowd.step(seconds, [], true);
        if (seconds === passingADoor.raiseAt) passingADoor.raise(crowd, first, first + 1);
        if (ints[row + RESIDENT_INT.asideTick] !== 0 && seconds * DECISION_HZ > ints[row + RESIDENT_INT.asideTick]! + 1) break;
      }
      hours.set(wereOpen);
      const left = ints[row + RESIDENT_INT.nextDecisionTick]! - ints[row + RESIDENT_INT.arriveTick]!;
      expect(ints[row + RESIDENT_INT.arriveTick]! - arrived, `a stay of ${planned} ticks: how much later she arrives (ticks)`).toBeGreaterThan(planned === 20 ? 20 : 30);
      if (shuts) expect(`${left}/${ints[row + RESIDENT_INT.seat]}`, "the shop shut meanwhile: her stay (ticks) and her seat").toBe(`0/${NO_SEAT}`);
      else expect(left, `a stay of ${planned} ticks: what is left of it (ticks)`).toBeGreaterThanOrEqual(least);
    }
  });
});

describe("given two people who come to blows, on the host's screen, on a guest's, and on a peer's who hears of it only at the end", () => {
  const cases = [
    // mutation: sed -i 's/^  return intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.fight/  return false/' src/game/ai/civilians/civilian-plan.ts
    { it: "when two talking at a door fight until the time is up, then nobody jumps", meeting: talkingAtADoor, ending: "time" },
    // mutation: sed -i 's/^  if (since >= ASIDE_SECONDS) return;/  if (since < Infinity) return;/' src/game/ai/civilians/society-activity.ts
    { it: "when one of two at a door is knocked out, then nobody jumps", meeting: talkingAtADoor, ending: "knock-out" },
    // mutation: sed -i 's/RESIDENT_INT.legPurpose) === PURPOSE.fight \&\& drawnAt/RESIDENT_INT.fightTick) !== NEVER_TICK \&\& drawnAt/' src/game/ai/civilians/civilian-plan.ts
    { it: "when the police take one of two at a door and let the other go, then nobody jumps", meeting: talkingAtADoor, ending: "arrest" },
    // mutation: sed -i 's/ += FOUGHT\[2\]! \*/ += 0 */' src/game/ai/civilians/civilian-leg.ts
    { it: "when two waiting at a kerb fight until the time is up, then nobody jumps", meeting: waitingAtAKerb, ending: "time" },
    // mutation: sed -i 's/^  const toGo = Math.max(0, .*/  const toGo = 0;/' src/game/ai/civilians/civilian-leg.ts
    { it: "when two who pushed past each other fight until the time is up, then both come back for it and nobody jumps", meeting: passingInTheStreet, ending: "time" },
    // mutation: sed -i 's/^  const later = end - (tick - back);/  const later = end - tick;/' src/game/ai/civilians/society-reactions.ts
    { it: "when one of two who pushed past each other is knocked out, then nobody jumps", meeting: passingInTheStreet, ending: "knock-out" },
    // mutation: sed -i 's/^    endFight(state, resident);/    endFight(state, resident);\n    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.asideTick] = 0;/' src/game/ai/civilians/society-reactions.ts
    { it: "when the police take one of two who pushed past each other and let the other go, then nobody jumps", meeting: passingInTheStreet, ending: "arrest" },
    // mutation: sed -i '/^  if (seen) setAside(state, resident, drawn.x, drawn.z, tick);/d' src/game/ai/civilians/society-reactions.ts
    { it: "when someone pushes past one who stands at a door, then she comes back to him, he steps out to her and nobody jumps", meeting: passingADoor, ending: "time" },
    // mutation: sed -i '/^  FOUGHT\[0\] = asideSeconds /d' src/game/ai/civilians/civilian-leg.ts
    { it: "when a walker the player shoved turns on him, then she comes back for him and does not jump", meeting: shovedByThePlayer, ending: "time" },
  ] as const;

  for (const testCase of cases) {
    it(testCase.it, () => {
      const seen = live(testCase.meeting, testCase.ending);
      expect(seen.swings, "control: frames in which the one who starts it swings").toBeGreaterThan(5);
      expect(seen.frames, "control: frames each of them is seen").toBeGreaterThan(50);
      if (testCase.ending !== "time") expect(seen.secondShown, "control: the other is off the street").toBe(0);
      expect(seen.widest, "the farthest anyone is drawn from where she was a frame before (m)").toBeLessThan(STRIDE);
      if (testCase.meeting.raiseAt === passingInTheStreet.raiseAt) expect(seen.onward, "metres she has walked on the way she was going, five seconds after").toBeGreaterThan(4);
      expect(new Set(seen.digests).size, "cities the host, the guest and the late peer have between them").toBe(1);
    });
  }
});
