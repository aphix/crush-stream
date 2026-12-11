// Probe: guard internals for two cars in a time window of the figure-8 long field. args: difficulty carA carB t0 t1
import { race, COURSES } from "../src/game/ai/race-ai.test-util.ts";
import { GUARD_DEBUG } from "../src/game/ai/contact-guard.ts";

const [difficulty, a, b, t0, t1] = [process.argv[2] === "medium" ? "medium" : "hard", Number(process.argv[3]), Number(process.argv[4]), Number(process.argv[5]), Number(process.argv[6])] as const;
const track = COURSES.find((c) => c.id === "figure-8")!;
GUARD_DEBUG.a = a;
GUARD_DEBUG.b = b;
let step = 0;
race(track, 11, 0, 7, t1 + 1, difficulty, undefined, (cars, session) => {
  GUARD_DEBUG.on = session.time >= t0 && session.time <= t1;
  if (GUARD_DEBUG.on && ++step % 12 === 0) console.log(`T ${session.time.toFixed(2)} car${a} (${cars[a]!.group.position.x.toFixed(1)}, ${cars[a]!.group.position.z.toFixed(1)}) car${b} (${cars[b]!.group.position.x.toFixed(1)}, ${cars[b]!.group.position.z.toFixed(1)})`);
});
process.exit(0);
