import { beforeEach, describe, expect, it } from "vitest";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { LOOK_HZ } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { FRAME_SECONDS, newCrowd, shownResident, stepUntilShown } from "../ai/civilians/civilian-crowd.test-util.ts";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { residentFirstName, residentNameText } from "../ai/civilians/civilian-mood.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { COP_MODE } from "../ai/openworld-crime/foot-cops.ts";
import { weighLastDecision } from "../ai/civilians/civilian-weighed.ts";
import { HEADS_SHOWN } from "../hud/head-labels.ts";
import { CrowdMinds } from "../present/minds/crowd-minds.ts";
import { MindsWorld } from "../present/minds/minds-read.ts";
import { StandInWorker } from "../present/minds/minds.test-util.ts";
import { mindOf, subjectOf } from "../hud/mind-readers.ts";
import { PEOPLE_STATS } from "../hud/people-stats.ts";
import { CASE_KIND } from "../ai/openworld-crime/case-table.ts";
import { societyReport } from "../hud/society-report.ts";
import { OpenWorldThoughts } from "./engine-openworld-thoughts.ts";

const map = buildFixtureMap();
const FRAMES_A_SECOND = 1 / FRAME_SECONDS;

/** The debug view over a crowd with somebody out, and how often it asked for that crowd. */
class Rig {
  readonly crowd = newCrowd(map);
  readonly person: number;
  reads = 0;
  aimed = -1;
  aimedCop = -1;
  /** The city's cops as they are drawn: the first is on the street. */
  readonly cops = createCrowdPoses(2);
  footAt: { x: number; z: number } | null = null;
  readonly workers: StandInWorker[] = [];
  /** Needle's side, on, over the same crowd, with a stand-in for its worker. */
  readonly minds = this.mindsOver(this.crowd);
  readonly view = new OpenWorldThoughts({
    crowd: () => {
      this.reads++;
      return this.crowd;
    },
    minds: () => this.minds,
    needleStatus: () => this.minds.status() ?? "off",
    seen: () => true,
    spot: () => true,
    foot: (out) => this.footAt !== null && Object.assign(out, this.footAt) !== null,
    aimed: () => this.aimed,
    aimedCop: () => this.aimedCop,
    cops: () => this.cops,
    copFile: () => ({ suspect: { subject: this.person, kind: CASE_KIND.jaywalk }, duty: { mode: COP_MODE.respond, partners: [1] } }),
  });

  constructor() {
    stepUntilShown(this.crowd);
    this.person = shownResident(this.crowd);
  }

  private mindsOver(crowd: CivilianCrowd): CrowdMinds {
    const world = Object.assign(new MindsWorld(), { state: crowd.state, poses: crowd.poses });
    const minds = new CrowdMinds(crowd.state.capacity, world, () => {
      const worker = new StandInWorker();
      this.workers.push(worker);
      return worker;
    });
    minds.setOn(true);
    return minds;
  }

  /** A second of frames with the eye where the person is. */
  watchASecond(): void {
    const { x, z } = this.crowd.poses;
    for (let frame = 0; frame < FRAMES_A_SECOND; frame++) this.view.frame(x[this.person]!, z[this.person]!, FRAME_SECONDS);
  }
}

/** Everything the view can say of `crowd` now, as one text. */
function everythingSaid(crowd: CivilianCrowd, person: number): string {
  const { state, poses } = crowd;
  const tick = tickAt(crowd.crowdSeconds);
  return JSON.stringify([societyReport(state, tick, null), mindOf(subjectOf(state, poses, person, tick), weighLastDecision(state, person), null)]);
}

let rig: Rig;
beforeEach(() => {
  rig = new Rig();
});

describe("given the debug view's two switches over a street with somebody on it", () => {
  // mutation: sed -i 's/^    if (this.societyOn) this.readSociety();/    this.readSociety();/' src/game/engine/engine-openworld-thoughts.ts
  it("when both are off, then a second of frames reads nothing of the crowd and has nothing to show", () => {
    rig.view.show(false, false, -1);
    rig.watchASecond();
    expect(rig.reads, "times the crowd was asked for").toBe(0);
    expect([rig.view.heads, rig.view.mind, rig.view.society], "to show").toEqual([null, null, null]);
  });

  // mutation: sed -i 's/this.sinceHeads >= 1 \/ LOOK_HZ/this.sinceHeads > 0/' src/game/engine/engine-openworld-thoughts.ts
  it("when the thoughts are on, then the words are made a few times a second, not every frame, for the nearest first and few at once", () => {
    rig.view.show(true, false, -1);
    rig.watchASecond();
    expect(rig.reads, "times read in a second").toBeLessThanOrEqual(LOOK_HZ + 1);
    expect(rig.view.heads![0]!.id, "the nearest").toBe(rig.person);
    expect(rig.view.heads!.length, "labels").toBeLessThanOrEqual(HEADS_SHOWN);
    expect(rig.view.society, "the other switch is off").toBeNull();
  });

  it("when he lines the people up by hunger, then the society's list is there at once, most hungry first, and it is gone with the stat put away or the panel switched off", () => {
    rig.view.show(false, true, -1);
    rig.watchASecond();
    expect(rig.view.society!.ranking, "before he picks one").toBeNull();
    rig.view.show(false, true, PEOPLE_STATS.findIndex(({ label }) => label === "Hungry"));
    const levels = rig.view.society!.ranking!.people.map(({ level }) => level);
    expect(levels.length, "people listed").toBeGreaterThan(1);
    for (let at = 1; at < levels.length; at++) expect(levels[at]!, `place ${at + 1} in the list`).toBeLessThanOrEqual(levels[at - 1]!);
    const top = rig.view.society!.ranking!.people[0]!;
    expect(rig.view.levelOf!(top.resident), "what Q/E goes by").toBeCloseTo(top.level, 1);
    rig.view.show(false, true, -1);
    expect([rig.view.society!.ranking, rig.view.levelOf], "put away").toEqual([null, null]);
    rig.view.show(false, true, 0);
    rig.view.show(false, false, 0);
    expect(rig.view.levelOf, "the panel off").toBeNull();
    rig.view.show(false, true, 0);
    expect(rig.view.society!.ranking, "the panel on again, the pick still his").not.toBeNull();
  });

  it("when a switch goes off again, then what it showed is gone", () => {
    rig.view.show(true, true, -1);
    rig.aimed = rig.person;
    rig.watchASecond();
    expect([rig.view.heads, rig.view.mind, rig.view.society].includes(null), "control: all three were shown").toBe(false);
    rig.view.show(false, false, -1);
    expect([rig.view.heads, rig.view.mind, rig.view.society], "to show").toEqual([null, null, null]);
  });
});

describe("given the thoughts on and one person out", () => {
  it("when she is aimed at, or the player stands beside her, then the panel is her mind; with neither there is none", () => {
    const name = residentNameText(rig.crowd.state, rig.person);
    rig.view.show(true, false, -1);
    rig.watchASecond();
    expect(rig.view.mind, "nobody aimed at or beside him").toBeNull();
    rig.aimed = rig.person;
    rig.watchASecond();
    expect(rig.view.mind!.title, "aimed at").toContain(name);
    rig.aimed = -1;
    rig.footAt = { x: rig.crowd.poses.x[rig.person]! + 1, z: rig.crowd.poses.z[rig.person]! };
    rig.watchASecond();
    expect(rig.view.mind!.title, "beside him").toContain(name);
  });

  it("when a cop is watched, then the panel is about the cop, not whoever stands beside the player, and it goes back to her once the cop is not", () => {
    rig.view.show(true, false, -1);
    rig.footAt = { x: rig.crowd.poses.x[rig.person]! + 1, z: rig.crowd.poses.z[rig.person]! };
    rig.aimedCop = 0;
    rig.watchASecond();
    expect(rig.view.mind!.title, "the panel").toMatch(/^Officer /);
    rig.aimedCop = -1;
    rig.watchASecond();
    expect(rig.view.mind!.id, "the cop walked off").toBe(rig.person);
  });

  // mutation: sed -i 's/ || resident === except) continue;/) continue;/' src/game/engine/engine-openworld-thoughts.ts
  it("when the panel is her mind, then she has no label over her head; with no panel she has one: her first name, then one line of what she does and where", () => {
    const { state } = rig.crowd;
    rig.view.show(true, false, -1);
    rig.watchASecond();
    const hers = rig.view.heads!.find((head) => head.id === rig.person)!;
    expect(hers.name, "the name alone").toBe(residentFirstName(state, rig.person));
    expect(state.map.places.some((place) => hers.line.endsWith(place.name)), `one line, down to the place: "${hers.line}"`).toBe(true);
    rig.aimed = rig.person;
    rig.watchASecond();
    expect(rig.view.mind!.id, "control: the panel is hers").toBe(rig.person);
    expect(rig.view.heads!.some((head) => head.id === rig.person), "a label of hers beside the panel").toBe(false);
  });

  // mutation: sed -i 's/^    const about = this.personAbout(state, poses);/&\n    minds?.lookAt(about);/' src/game/engine/engine-openworld-thoughts.ts
  it("when her mind is shown, then Needle is asked nothing by it; once a look has asked, the panel says Needle is thinking, and then that the thought is its own, and her label says that thought in one line", () => {
    rig.view.show(true, true, -1);
    rig.aimed = rig.person;
    rig.watchASecond();
    expect([rig.workers.length, rig.view.mind!.needle!.thought], "workers made and her thought before a look").toEqual([0, null]);
    rig.minds.lookAt(rig.person);
    rig.workers[0]!.reply({ kind: "ready" });
    rig.watchASecond();
    expect(rig.view.mind!.needle!.thought!.by, "while it is asked").toBe("thinking");
    rig.workers[0]!.answer('<tool_call>[{"name":"ignore","arguments":{}}]');
    rig.watchASecond();
    expect([rig.view.mind!.needle!.thought!.by, rig.view.mind!.needle!.asks[0]!.became], "once it has answered").toEqual(["needle", "taken"]);
    const { text } = rig.view.mind!.needle!.thought!;
    rig.aimed = -1;
    rig.watchASecond();
    expect(rig.view.heads!.find((head) => head.id === rig.person)!.line, "her label").toBe(text);
    // The city's numbers are read once a tick and this crowd stands still: switched on anew, they are read again.
    rig.view.show(false, false, -1);
    rig.view.show(false, true, -1);
    rig.watchASecond();
    expect(rig.view.society!.needle!.totals, "the totals").toMatch(/^thoughts: 1 asked · 1 taken, [01] unlike the rules · ideas: 0 asked, 0 agreed, 0 taken · median /);
  });

  it("when a guest's own copy of the society is read at the host's second, then it says what the host's says", () => {
    const guest = newCrowd(map);
    guest.hear(rig.crowd.eventLog());
    guest.step(rig.crowd.crowdSeconds, [], false);
    expect(everythingSaid(guest, rig.person) === everythingSaid(rig.crowd, rig.person), "word for word").toBe(true);
  });
});
