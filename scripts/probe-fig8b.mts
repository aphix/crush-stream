import { COURSES } from "../src/game/ai/race-ai.test-util.ts";
import { RaceBrain } from "../src/game/ai/race-ai.ts";
import { kinematicContacts } from "../src/game/world/race-contact.test-util.ts";

if (process.env.BASE === "1") Reflect.set(RaceBrain.prototype, "rivalCrossCap", () => undefined);
for (const difficulty of ["medium", "hard"] as const) {
  for (const track of COURSES.filter((t) => t.id !== "oval" && t.id !== "city")) {
    const r = kinematicContacts(track, 8, 0, 2, difficulty);
    console.log(difficulty, track.id, "short hits", r.hits.length, "finished", r.finished);
  }
  const oval = COURSES.find((c) => c.id === "oval")!;
  const o = kinematicContacts(oval, 8, 0, 8, difficulty);
  console.log(difficulty, "oval long hits", o.hits.length, "finished", o.finished);
}
process.exit(0);
