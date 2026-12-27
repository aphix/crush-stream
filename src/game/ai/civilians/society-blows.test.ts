import { describe, expect, it } from "vitest";
import { tickAt } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, JAIL_TICKS, JAYWALK_CUSTODY_TICKS, NEVER_TICK, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { applyReactionEvents, queueEvents } from "./civilian-events.ts";
import { CivilianBlow, findCivilianBlow, knockoutBlow } from "./society-activity.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { placeIn, stageResident } from "./society.test-util.ts";

const NOON = 12;
const HOME_A1 = placeIn(societyMap, "Rowhome A1-1");

/** Two neighbours at one door in a fight the lower id started; the crowd second they square up. */
function fight() {
  const cast = newCast(NOON);
  const { state, resident, neighbour } = cast;
  for (const person of [resident, neighbour]) stageResident(state, person, { place: HOME_A1, tick: cast.tick });
  queueEvents(state, cast.tick, [EVENT_KIND.fight, neighbour, cast.tick / 2, EVENT_KIND.alongside, resident, cast.tick / 2]);
  applyReactionEvents(state, cast.tick + EVENT_LEAD_TICKS);
  return { state, starter: resident, victim: neighbour, arrive: (cast.tick + EVENT_LEAD_TICKS) / 2 };
}

describe("given two civilians in a fight", () => {
  it("when its 8 s are searched for blows, then they land only on the one who did not start it, the first 0.3 s after they square up and the next 1.2 s later", () => {
    const { state, starter, victim, arrive } = fight();
    const out = new CivilianBlow();
    const search = (fromSeconds: number, toSeconds: number, first: number): number => {
      out.fromSeconds = fromSeconds;
      out.toSeconds = toSeconds;
      return findCivilianBlow(state, first, out);
    };
    expect(search(arrive + 0.2, arrive + 0.4, 0), "the first blow's striker").toBe(starter);
    expect(out.victim, "its victim").toBe(victim);
    expect(search(arrive + 0.2, arrive + 0.4, victim), "searched from the victim on: she lands none").toBe(-1);
    expect(search(arrive + 0.4, arrive + 1.4, 0), "between blows").toBe(-1);
    expect(search(arrive + 1.4, arrive + 1.6, 0), "the second blow").toBe(starter);
  });

  const arrests = [
    // mutation: sed -i 's/ || isOffStreet(state, resident, landing \* DECISION_HZ)//' src/game/ai/civilians/society-activity.ts
    { it: "when the police take the one who started it for jaywalking a second in, then no blow of hers lands until she is let out", kind: EVENT_KIND.jaywalk, held: JAYWALK_CUSTODY_TICKS },
    // mutation: sed -i '/^  dropCarLeg(state, resident, struck);/{n;d}' src/game/ai/civilians/society-reactions.ts
    { it: "when the police take the one who started it for the fight a second in, then no blow of hers lands until she is let out", kind: EVENT_KIND.bust, held: JAIL_TICKS },
  ] as const;

  for (const arrest of arrests) {
    it(arrest.it, () => {
      const { state, starter, victim, arrive } = fight();
      const taken = tickAt(arrive + 1);
      queueEvents(state, taken, [arrest.kind, starter, arrive + 1]);
      const out = new CivilianBlow();
      const landed: number[] = [];
      for (let tick = taken; tick < taken + arrest.held; tick++) {
        applyReactionEvents(state, tick);
        out.fromSeconds = tick / DECISION_HZ;
        out.toSeconds = (tick + 1) / DECISION_HZ;
        if (findCivilianBlow(state, 0, out) === starter) landed.push(out.landing);
      }
      expect(landed, `crowd seconds at which she hits ${victim} from custody`).toHaveLength(0);
      expect(state.ints[starter * RESIDENT_INT_STRIDE + RESIDENT_INT.nextDecisionTick], "the tick she is let out").toBe(taken + arrest.held);
      expect(state.ints[starter * RESIDENT_INT_STRIDE + RESIDENT_INT.fightTick], "the fight she is in when she is let out").toBe(NEVER_TICK);
    });
  }

  it("when the knock-out blow is drawn for a thousand victims, then between 55 and 65 in a hundred have one, each from 2 to 5, and a victim's is the same every time it is asked", () => {
    let some = 0;
    for (let victim = 0; victim < 1000; victim++) {
      const blow = knockoutBlow(9, victim, 400);
      expect(knockoutBlow(9, victim, 400), `victim ${victim} asked again`).toBe(blow);
      if (blow === 0) continue;
      some++;
      expect(blow >= 2 && blow <= 5, `victim ${victim}: blow ${blow}`).toBe(true);
    }
    expect(some >= 550 && some <= 650, `${some} of 1000 fights end in a knock-out`).toBe(true);
  });
});
