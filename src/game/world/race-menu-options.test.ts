import { describe, expect, it } from "vitest";
import { courseLaps, DEFAULT_RACE_OPTIONS, type RaceMode, type RaceOptions } from "../match/types.ts";
import { courseTap, selectAll } from "../hud/setup-patch.ts";
import { setGround } from "./ground.ts";
import { frame, makeWorld, type World } from "./race-world.test-util.ts";
import { CAMPAIGN, TRACKS } from "./tracks/index.ts";
import { parseTrack } from "./track-schema.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";

/** A world in race mode (the setup card up), run through `body` and always left again. */
function inRaceMode(body: (w: World) => void): void {
  const w = makeWorld();
  w.race.enter();
  try {
    body(w);
  } finally {
    w.race.exit();
    setGround(null);
  }
}

const optionsOf = (w: World): RaceOptions => w.race.hud().options;
const nameOf = (w: World, id: string): string => w.race.hud().courses.find((c) => c.id === id)!.name;

/** Frames until the race menu `menu` is up (a watched race of AI cars runs itself out). */
function untilMenu(w: World, menu: "results" | "standings"): void {
  const state = { acc: 0 };
  for (let n = 0; n < 60 * 600 && w.race.menu !== menu; n++) frame(w, state);
  expect(w.race.menu).toBe(menu);
}

/** Options none of which is a default (the course is the one under test). */
const NON_DEFAULT: Partial<RaceOptions> = { spectate: true, police: true, noReset: true, laps: 5, aiCount: 4, aggression: 0.8, aiDifficulty: "easy" };

describe("given the setup card with watch, police, no reset, 5 laps, 4 AI cars, 80% aggression and easy AI", () => {
  it("when a course is picked on the card, then only the course changes, before a race and back at the card after one", () => {
    inRaceMode((w) => {
      w.race.command({ type: "options", options: NON_DEFAULT });
      const before = optionsOf(w);
      for (const [key, value] of Object.entries(NON_DEFAULT)) expect(before[key as keyof RaceOptions], `${key} was taken`).toBe(value);
      const pickAll = (when: string): void => {
        for (const c of w.race.hud().courses) {
          w.race.command({ type: "options", options: { trackId: c.id } });
          const after = optionsOf(w);
          for (const key of Object.keys(before) as (keyof RaceOptions)[]) expect(after[key], `${when}: after picking ${c.name}: ${key}`).toBe(key === "trackId" ? c.id : before[key]);
        }
      };
      pickAll("on the first card");
      w.race.command({ type: "start" });
      w.race.command({ type: "quit" });
      expect(w.race.menu).toBe("setup");
      pickAll("on the card after a race");
    });
  });
});

describe("given the setup card and a player who has not touched the laps", () => {
  it("when he picks the figure-8 and then another course, then the figure-8 offers 5 laps and the other 3 again", () => {
    inRaceMode((w) => {
      w.race.command({ type: "options", options: { trackId: "figure-8" } });
      expect(optionsOf(w).laps, "the figure-8's laps").toBe(5);
      w.race.command({ type: "options", options: { trackId: "city" } });
      expect(optionsOf(w).laps, "the city's laps").toBe(3);
    });
  });

  it("when he asks for 12 laps and then for 99, then he gets 12 and the most there are, 20", () => {
    inRaceMode((w) => {
      w.race.command({ type: "options", options: { laps: 12 } });
      expect(optionsOf(w).laps, "his count").toBe(12);
      w.race.command({ type: "options", options: { laps: 99 } });
      expect(optionsOf(w).laps, "past the end").toBe(20);
    });
  });

  it("when a campaign comes to the figure-8, then that round runs 5 laps, and the count he picked if he picked one", () => {
    const roundLaps = (options: Partial<RaceOptions>): number => {
      let laps = 0;
      inRaceMode((w) => {
        w.race.command({ type: "options", options: { ...options, campaign: ["figure-8", "oval"] } });
        w.race.command({ type: "campaign" });
        laps = w.race.hud().laps;
      });
      return laps;
    };
    expect(roundLaps({}), "untouched").toBe(5);
    expect(roundLaps({ laps: 2 }), "picked").toBe(2);
  });

  it("when a race on the figure-8 is over and he goes on to the next course and round to the figure-8 again, then each course runs its own count and the card holds it", () => {
    inRaceMode((w) => {
      w.race.command({ type: "options", options: { trackId: "figure-8", spectate: true, aiCount: 1 } });
      w.race.command({ type: "start" });
      const ran: string[] = [];
      for (let course = 0; course <= CAMPAIGN.length; course++) {
        const { laps, options } = w.race.hud();
        ran.push(`${options.trackId} ${laps} ${options.laps}`);
        w.race.command({ type: "end" });
        w.race.command({ type: "next" });
      }
      expect(ran[0], "the figure-8 he picked").toBe("figure-8 5 5");
      expect(ran[ran.length - 1], "the figure-8, come round to").toBe("figure-8 5 5");
      expect(ran.slice(1, -1).filter((row) => !row.endsWith(" 3 3")).join(), "the courses between that ran another count than 3").toBe("");
      expect(new Set(ran).size, "control: every course was run").toBe(CAMPAIGN.length);
    });
  });

  it("when a public host's own rules name no laps, then a campaign's figure-8 round still runs 5", () => {
    inRaceMode((w) => {
      w.race.command({ type: "options", options: { campaign: ["figure-8", "oval"] } });
      w.race.command({ type: "program", options: { aiCount: 1 } });
      w.race.command({ type: "campaign" });
      expect(w.race.hud().laps).toBe(5);
    });
  });

  it("when a course's file is read, then the lap count in it is the one the race runs", () => {
    const courses = TRACKS.map(parseTrack);
    expect(courses.map(({ id, laps }) => `${id} ${laps}`).join()).toBe(courses.map(({ id }) => `${id} ${courseLaps(id)}`).join());
  });
});

describe("given the setup card", () => {
  it("when it first opens, then the campaign has every course in the campaign's own order", () => {
    expect(DEFAULT_RACE_OPTIONS.campaign.join()).toBe(CAMPAIGN.join());
    inRaceMode((w) => expect(optionsOf(w).campaign.join()).toBe(CAMPAIGN.join()));
  });

  it("when it first opens, then every course on the race menu is in the campaign, before any is ticked off", () => {
    const campaign = new Set(DEFAULT_RACE_OPTIONS.campaign);
    for (const id of TRACKS.map((raw) => parseTrack(raw).id)) expect(campaign.has(id), `${id} is in the default campaign`).toBe(true);
  });

  it("when it first opens, then the rivals are on medium AI", () => {
    inRaceMode((w) => expect(optionsOf(w).aiDifficulty).toBe("medium"));
  });

  it("when everything is unticked and three courses are ticked in turn, then the campaign is those three in tap order and round 1 is the first tapped", () => {
    inRaceMode((w) => {
      const pick = (campaign: readonly string[]): void => w.race.command({ type: "options", options: { campaign } });
      pick([]);
      expect(optionsOf(w).campaign).toHaveLength(0);
      pick(["stunt"]);
      pick(["stunt", "oval"]);
      pick(["stunt", "oval", "city"]);
      expect(firstMismatch(optionsOf(w).campaign, ["stunt", "oval", "city"])).toBeUndefined();
      w.race.command({ type: "campaign" });
      const hud = w.race.hud();
      expect(hud.mode).toBe("campaign");
      expect(firstMismatch(hud.campaign!.tracks, ["stunt", "oval", "city"])).toBeUndefined();
      expect(hud.trackName).toBe(nameOf(w, "stunt"));
      expect(firstMismatch(optionsOf(w).campaign, ["stunt", "oval", "city"]), "the pick stays for the next campaign").toBeUndefined();
    });
  });

  it("when the pick names unknown courses and repeats, then they drop and the rest keep the order they came in", () => {
    inRaceMode((w) => {
      w.race.command({ type: "options", options: { campaign: ["rally", "nowhere", "rally", "city", "../x"] } });
      expect(firstMismatch(optionsOf(w).campaign, ["rally", "city"])).toBeUndefined();
    });
  });

  it("when Campaign is started with no course ticked, then nothing starts and the card stays up", () => {
    inRaceMode((w) => {
      w.race.command({ type: "options", options: { campaign: [] } });
      w.race.command({ type: "campaign" });
      const hud = w.race.hud();
      expect(hud.mode).toBe("single");
      expect(hud.phase).toBe(null);
      expect(w.race.menu).toBe("setup");
    });
  });

  it("when another option changes after the pick, then the pick is kept", () => {
    inRaceMode((w) => {
      w.race.command({ type: "options", options: { campaign: ["rally", "oval"] } });
      w.race.command({ type: "options", options: { laps: 2, trackId: "city" } });
      expect(firstMismatch(optionsOf(w).campaign, ["rally", "oval"])).toBeUndefined();
    });
  });
});

describe("given a Watch campaign of the rally and then the oval, the reverse of the campaign's own order", () => {
  it("when each round runs out and Next is pressed, then the rounds race on those courses in that order and the campaign ends back at the card", () => {
    inRaceMode((w) => {
      // The rounds run out unwatched: the claim is their courses and menus, so no skin is drawn.
      w.skin = false;
      w.race.command({ type: "options", options: { laps: 1, aiCount: 3, spectate: true, campaign: ["rally", "oval"] } });
      w.race.command({ type: "campaign" });
      expect(w.race.hud().trackName).toBe(nameOf(w, "rally"));
      untilMenu(w, "results");
      w.race.command({ type: "next" });
      expect(w.race.hud().menu).toBe("standings");
      expect(w.race.hud().campaign!.round).toBe(1);
      w.race.command({ type: "next" });
      expect(w.race.hud().trackName).toBe(nameOf(w, "oval"));
      untilMenu(w, "results");
      w.race.command({ type: "next" });
      w.race.command({ type: "next" });
      expect(w.race.menu, "the two picked rounds were the whole campaign").toBe("setup");
    });
  });
});

describe("given the setup card's Mode row set to Campaign", () => {
  it("when a campaign is started and quit again, then the Mode is still Campaign with its picks, and an unknown mode is ignored", () => {
    inRaceMode((w) => {
      expect(optionsOf(w).mode).toBe("single");
      w.race.command({ type: "options", options: { mode: "campaign", laps: 1, aiCount: 3, spectate: true, campaign: ["oval"] } });
      w.race.command({ type: "campaign" });
      w.race.command({ type: "quit" });
      expect(optionsOf(w).mode).toBe("campaign");
      expect(firstMismatch(optionsOf(w).campaign, ["oval"])).toBeUndefined();
      w.race.command({ type: "options", options: { mode: "tournament" as unknown as RaceMode } });
      expect(optionsOf(w).mode).toBe("campaign");
    });
  });
});

describe("given a setup menu rendered from a HUD snapshot older than the last option change", () => {
  it("when a course card is tapped, then it sends only the course (its own key) and the newer option survives", () => {
    inRaceMode((w) => {
      const stale = optionsOf(w);
      w.race.command({ type: "options", options: { laps: 5, police: true } });
      const patch = courseTap(stale, "city");
      expect(firstMismatch(Object.keys(patch), ["trackId"])).toBeUndefined();
      w.race.command({ type: "options", options: patch });
      expect(optionsOf(w).trackId).toBe("city");
      expect(optionsOf(w).laps).toBe(5);
      expect(optionsOf(w).police).toBe(true);
    });
  });

  it("when a card is tapped in Campaign mode, or Select all is, then it sends only the campaign list and the newer option survives", () => {
    inRaceMode((w) => {
      w.race.command({ type: "options", options: { mode: "campaign", campaign: [] } });
      const stale = optionsOf(w);
      w.race.command({ type: "options", options: { aiCount: 4 } });
      const tick = courseTap(stale, "rally");
      expect(firstMismatch(Object.keys(tick), ["campaign"])).toBeUndefined();
      w.race.command({ type: "options", options: tick });
      const all = selectAll(optionsOf(w), w.race.hud().courses.map((c) => c.id));
      expect(firstMismatch(Object.keys(all), ["campaign"])).toBeUndefined();
      expect(optionsOf(w).aiCount).toBe(4);
      expect(firstMismatch(optionsOf(w).campaign, ["rally"])).toBeUndefined();
      w.race.command({ type: "options", options: all });
      expect(optionsOf(w).campaign.length).toBe(w.race.hud().courses.length);
      expect(optionsOf(w).mode).toBe("campaign");
    });
  });
});
