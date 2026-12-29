import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { EVENT_KIND, PURPOSE } from "../civilians/civilian-constants.ts";
import { MOOD } from "../civilians/civilian-names.ts";
import { COP_RUN_SPEED, EVENT_WATCH, STORY_INTEREST } from "./auto-constants.ts";
import { AMBULANCE } from "../openworld-traffic/ambulance.ts";
import { activityLine } from "../civilians/civilian-activity.ts";
import { activityInterest, ambulanceInterest, copInterest, driverInterest, eventInterest, moodInterest, purposeInterest } from "./auto-interest.ts";

const DRIVING_MPS = 12;
const CRAWL_MPS = 2;

describe("given what the Auto camera finds interesting", () => {
  it("when civilians fight, are arrested or shove, then each is more to watch than buying, and buying more than a stroll", () => {
    const fight = [ACTIVITY.swing, ACTIVITY.hit, ACTIVITY.block, ACTIVITY.arresting, ACTIVITY.cuffing].map(activityInterest);
    expect(Math.min(...fight), "the least of a fight and an arrest").toBeGreaterThan(activityInterest(ACTIVITY.bump));
    expect(activityInterest(ACTIVITY.bump), "a shove").toBeGreaterThan(activityInterest(ACTIVITY.buy));
    expect(activityInterest(ACTIVITY.buy), "buying at a counter").toBeGreaterThan(activityInterest(ACTIVITY.none));
  });

  it("when moods are weighed, then anger and fear are more to watch than a fine day", () => {
    expect(moodInterest(MOOD.angry), "anger").toBeGreaterThan(moodInterest(MOOD.fine));
    expect(moodInterest(MOOD.afraid), "fear").toBeGreaterThan(moodInterest(MOOD.busy));
  });

  // mutation: sed -i 's/^  return OF_EVENT\[kind\]! \* Math.min(1, .*$/  return OF_EVENT[kind]! * (1 - ageSeconds \/ seconds);/' src/game/ai/openworld-auto/auto-interest.ts
  it("when a fight begins, then it is at its hottest until half its time is over, falls over the rest, and is nothing once it is over or before it began", () => {
    const window = EVENT_WATCH.fight![1];
    expect(eventInterest(EVENT_KIND.fight, 0), "the moment it begins").toBe(1);
    expect(eventInterest(EVENT_KIND.fight, window * 0.49), "just before the half").toBe(1);
    expect(eventInterest(EVENT_KIND.fight, window * 0.75), "half way through the rest").toBeCloseTo(0.5, 6);
    expect(eventInterest(EVENT_KIND.fight, window), "the end of its window").toBe(0);
    expect(eventInterest(EVENT_KIND.fight, -1), "before it began").toBe(0);
    expect(eventInterest(EVENT_KIND.bust, 0), "a bust").toBeGreaterThan(eventInterest(EVENT_KIND.push, 0));
    expect(eventInterest(EVENT_KIND.alongside, 0), "an event that only names the other party").toBe(0);
  });

  it("when someone run down has an ambulance called, then the call is worth a look for as long as help takes, and a danger (a street node, not a person) gives none", () => {
    expect(eventInterest(EVENT_KIND.ambulance, 0), "a call just made").toBeGreaterThan(eventInterest(EVENT_KIND.push, 0));
    expect(eventInterest(EVENT_KIND.ambulance, 15), "still waiting for help").toBeGreaterThan(0);
    expect(eventInterest(EVENT_KIND.danger, 0), "a node is no one to follow").toBe(0);
  });

  it("when cars are weighed, then a lit siren beats a car at speed, a car at speed beats a crawl, and a parked car is the least", () => {
    const readings = [driverInterest(DRIVING_MPS, true), driverInterest(DRIVING_MPS, false), driverInterest(CRAWL_MPS, false), driverInterest(0, false)];
    for (let at = 1; at < readings.length; at++) expect(readings[at - 1]!, `reading ${at - 1} (siren, speed, crawl, parked) over the next`).toBeGreaterThan(readings[at]!);
  });

  it("when a foot cop runs, then he is in pursuit and more to watch than one on his beat, and making an arrest is more still", () => {
    expect(copInterest(ACTIVITY.none, COP_RUN_SPEED), "at a run").toBeGreaterThan(copInterest(ACTIVITY.none, 1));
    expect(copInterest(ACTIVITY.arresting, 0), "making an arrest").toBeGreaterThan(copInterest(ACTIVITY.none, COP_RUN_SPEED));
  });

  it("when a driver gets out of a parked car, a witness phones the police or someone kneels by the hurt, then each is more to watch than buying at a counter", () => {
    const buying = activityInterest(ACTIVITY.buy);
    expect(activityInterest(ACTIVITY.carOut), "getting out of a car").toBeGreaterThan(buying);
    expect(activityInterest(ACTIVITY.phoneCall), "the witness on the phone").toBeGreaterThan(buying);
    expect(activityInterest(ACTIVITY.kneel), "kneeling by the hurt").toBeGreaterThan(buying);
    expect(activityInterest(ACTIVITY.phoneCall), "the call, more than a shove").toBeGreaterThan(activityInterest(ACTIVITY.bump));
  });

  it("when the ambulance is out, then loading at the scene is the hottest, on its way next, driving off the least, and none out is nothing", () => {
    expect(ambulanceInterest(AMBULANCE.loading), "loading").toBeGreaterThan(ambulanceInterest(AMBULANCE.coming));
    expect(ambulanceInterest(AMBULANCE.coming), "on its way").toBeGreaterThan(ambulanceInterest(AMBULANCE.leaving));
    expect(ambulanceInterest(AMBULANCE.leaving), "driving off").toBeGreaterThan(0);
    expect(ambulanceInterest(AMBULANCE.idle), "none out").toBe(0);
  });

  // mutation: sed -i 's/ ran: \[0.95, 25\],//' src/game/ai/openworld-auto/auto-constants.ts
  it("when somebody runs from the police, breaks out of their car, drives off in one or is put out of one, then each is a story from the moment it begins", () => {
    for (const kind of ["ran", "brokeOut", "getaway", "carStolen", "outOfCar", "fell", "resisted"] as const) expect(eventInterest(EVENT_KIND[kind], 0), kind).toBeGreaterThan(STORY_INTEREST);
    expect(eventInterest(EVENT_KIND.footChase, 0), "one that names a player and a cop, not a resident").toBe(0);
  });

  // mutation: sed -i 's/ howl: 0.75,/ howl: 0.1,/' src/game/ai/openworld-auto/auto-constants.ts
  it("when somebody howls at the moon, wears a bin, sings in the street or stands at a grave, or goes for the parked cars, then each is a story, and a stroll to work is none", () => {
    for (const doing of ["howl", "wearBin", "sing", "hugPost", "mourn"] as const) expect(activityInterest(ACTIVITY[doing]), doing).toBeGreaterThan(STORY_INTEREST);
    expect(purposeInterest(PURPOSE.breakIn), "trying the parked cars").toBeGreaterThan(STORY_INTEREST);
    expect(purposeInterest(PURPOSE.homeward), "on the way home").toBe(0);
  });

  it("when words are asked for what a civilian is doing, then a walk has none and a scene has its own", () => {
    expect(activityLine(ACTIVITY.none), "walking").toBeNull();
    expect(activityLine(ACTIVITY.carOut), "getting out of a car").toBe("getting out of a car");
    // re-pinned: the recoil clip now also plays for a danger seen (OwSociety-alarm), not only a hit taken
    expect(activityLine(ACTIVITY.recoil), "flinching").toBe("flinching back");
    expect(activityLine(ACTIVITY.phoneCall), "the only call the brain makes").toBe("calling an ambulance");
  });
});
