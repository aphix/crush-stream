import { describe, expect, it } from "vitest";
import { todoRow } from "../kernel/todo-row.test-util.ts";
import { AI_DIFFICULTIES } from "../ai/constants.ts";
import { COURSES } from "../ai/race-ai.test-util.ts";
import { kinematicContacts } from "./race-contact.test-util.ts";

/**
 * Full-sanity sweep, not a per-commit test: whole fields watched for any racer driving into another car, in the kinematic race (the brains
 * and the drive model, no crush: who drives into whom is the brains' decision). At aggression 0 every rival is as gentle as can be, and a
 * full grid (7 rivals and the AI-driven player slot) is the most crowded field. Medium and hard hold it: a medium rival is at most 10 ms
 * stale and its contact guard runs every slice. Easy rivals decide up to 200 ms late, so no clean-racing bar is claimed for them;
 * `race-ai.test.ts` holds their laps and road share. `race-contact.test.ts` runs the oval and the city per commit (so this sweep does not), with the
 * ramming field as its control. The mechanism, a holding driver's contact guard braking for a car ahead every slice, is pinned in `race-ai.test.ts`
 * ("given a stale medium driver ...").
 */
for (const difficulty of AI_DIFFICULTIES.slice(1)) {
  describe(`given every rival at aggression 0, as gentle as can be, at ${difficulty} AI, racing as the brains decide (the kinematic race)`, () => {
    for (const track of COURSES.filter((t) => t.id !== "oval" && t.id !== "city")) {
      it(`when a full grid of 8 races 2 laps of the ${track.id} course, then no racer drives into another car`, (t) => {
        const r = kinematicContacts(track, 8, 0, 2, difficulty);
        t.annotate(`${track.id}: ${r.touches.length} contacts, ${r.hits.length} racer-initiated, finished ${r.finished}/8`);
        expect(r.finished, "every car finished: the field raced").toBe(8);
        expect(r.hits).toHaveLength(0);
      });
    }
  });
}

/**
 * Two long fields at aggression 0: the figure-8 (its crossing, 11 racers, 7 laps) and the oval (a single loop, 8 laps), where a contact that grows late in a race shows. `limit`: race seconds allowed; 0 is the harness's own (half the top speed all the way round), which 11 cars queueing through the figure-8's crossing do not average.
 * The oval holds. The figure-8 does not yet, and `todo` says how far off it is (racer-initiated contacts, bar 0): the traces put them at the crossing, two cars on its two arms (a half lap apart along the road) meeting there. That is the racer's crossing cap and the guard's brake for a crossing car (docs/RACE_DESIGN.md: "A crossing car spans the road and no line avoids it: the racer's crossing cap and the guard's brake for it stand"), not the pass-side rules of `race-ai.ts` (mouth, rival lane, side kept).
 */
const LONG_FIELDS = [
  { course: "figure-8", racers: 11, laps: 7, limit: 200, todo: { medium: "1 racer-initiated contact (car 5 into car 3 at 34.85 s, closing 3.4 m/s), bar 0: a nudge at the crossing, 11 of 11 finish", hard: "2 racer-initiated contacts (car 7 into car 8 at 77.3 s closing 7.9 m/s, into car 9 at 99.5 s closing 5.3 m/s), bar 0: a bump at the crossing the player sees as a racer clipping another's rear, 11 of 11 finish" } },
  { course: "oval", racers: 8, laps: 8, limit: 0, todo: { medium: false, hard: false } },
] as const;

for (const difficulty of AI_DIFFICULTIES.slice(1)) {
  describe(`given every rival at aggression 0 on the figure-8 (11 racers, 7 laps) and the oval (8 laps), at ${difficulty} AI, racing as the brains decide (the kinematic race)`, () => {
    for (const { course, racers, laps, limit, todo } of LONG_FIELDS) {
      todoRow(`when ${racers} race ${laps} laps of the ${course} course, then no racer drives into another car`, todo[difficulty as "medium" | "hard"], (t) => {
        const track = COURSES.find((c) => c.id === course)!;
        const r = limit === 0 ? kinematicContacts(track, racers, 0, laps, difficulty) : kinematicContacts(track, racers, 0, laps, difficulty, limit);
        t.annotate(`${course}: ${r.touches.length} contacts, ${r.hits.length} racer-initiated, finished ${r.finished}/${racers}`);
        expect(r.finished, "every car finished: the field raced").toBe(racers);
        expect(r.hits).toHaveLength(0);
      });
    }
  });
}
