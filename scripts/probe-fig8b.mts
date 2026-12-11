import { COURSES } from "../src/game/ai/race-ai.test-util.ts";
import { kinematicContacts } from "../src/game/world/race-contact.test-util.ts";

const mode = process.argv[2] ?? "alone";
for (const difficulty of ["medium", "hard"] as const) {
  if (mode === "seq") {
    for (const track of COURSES.filter((t) => t.id !== "oval" && t.id !== "city")) {
      const r = kinematicContacts(track, 8, 0, 2, difficulty);
      console.log(difficulty, track.id, "short", r.hits.length, r.finished);
    }
  }
  const t = COURSES.find((c) => c.id === "figure-8")!;
  const r = kinematicContacts(t, 11, 0, 7, difficulty, 200);
  console.log(difficulty, "figure-8 long", r.touches.length, "touches", JSON.stringify(r.hits), r.finished);
}
process.exit(0);
