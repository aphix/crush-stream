// Probe (removed before the lane ends): the figure-8 long field at aggression 0, who hits whom at the crossing and what each brain and guard did in the 3 s before.
import { race, COURSES } from "../src/game/ai/race-ai.test-util.ts";
import { RaceBrain } from "../src/game/ai/race-ai.ts";
import { contests } from "../src/game/ai/contact-guard.ts";
import { GUARD_CONTEST_IDX, GUARD_NEED_IDX, GUARD_PUSH_IDX, GUARD_RISK_IDX } from "../src/game/ai/constants.ts";
import { classifyContact, type Sample } from "../src/game/world/race-contact.test-util.ts";
if (process.env.BASE === "1") Reflect.set(RaceBrain.prototype, "rivalCrossCap", () => undefined);
import { blankProjection, projectPath } from "../src/game/world/track.ts";
import { FRAME_HZ } from "../src/game/kernel/constants.ts";

const difficulty = (process.argv[2] ?? "hard") as "medium" | "hard";
const n = Number(process.argv[3] ?? 11);
const laps = Number(process.argv[4] ?? 7);
const track = COURSES.find((c) => c.id === "figure-8")!;
const KEEP = Math.round(3 * FRAME_HZ);
type Rec = { t: number; s: number; x: number; z: number; vx: number; vz: number; yaw: number; speed: number; bt: number; bb: number; ft: number; fb: number; need: number; push: number; risk: number };
const hist: Rec[][] = Array.from({ length: n }, () => []);
const lastTap: { t: number; b: number }[] = Array.from({ length: n }, () => ({ t: 0, b: 0 }));
const guardInfo: { need: number; push: number; risk: number }[] = Array.from({ length: n }, () => ({ need: 0, push: 0, risk: 0 }));
const lateOf: number[] = Array.from({ length: n }, () => 0);
const snapOf: any[] = [];
const origGuard = RaceBrain.prototype.guard;
RaceBrain.prototype.guard = function (self, others, held, dt, asked) {
  const out = origGuard.call(this, self, others, held, dt, asked);
  const tune = (this as any).tunes[self.id] as Float64Array;
  guardInfo[self.id] = { need: tune[GUARD_NEED_IDX]!, push: tune[GUARD_PUSH_IDX]!, risk: tune[GUARD_RISK_IDX]! };
  lateOf[self.id] = tune[GUARD_CONTEST_IDX]!;
  snapOf.length = 0;
  for (const o of others) snapOf.push(o);
  return out;
};
const HALF_LONG = 2.3;
const HALF_WIDE = 0.95;
function overlaps(a: any, b: any): boolean {
  for (const f of [a, b]) {
    for (const [ax, az] of [[Math.sin(f.yaw), Math.cos(f.yaw)], [Math.cos(f.yaw), -Math.sin(f.yaw)]] as const) {
      const reach = (c: any) => HALF_LONG * Math.abs(Math.sin(c.yaw) * ax + Math.cos(c.yaw) * az) + HALF_WIDE * Math.abs(Math.cos(c.yaw) * ax - Math.sin(c.yaw) * az);
      if (Math.abs((b.x - a.x) * ax + (b.z - a.z) * az) > reach(a) + reach(b)) return false;
    }
  }
  return true;
}
const proj = blankProjection();
const hint: number[] = Array.from({ length: n }, () => -1);
const lastPair = new Map<number, number>();
const samples: Sample[][] = Array.from({ length: n }, () => []);
let step = 0;
const t0 = Date.now();
const run = race(track, n, 0, laps, 200, difficulty, (id, out) => { lastTap[id] = { t: out.throttle, b: out.brake }; }, (cars, session) => {
  step++;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const ca = cars[a]!;
      const cb = cars[b]!;
      if (!overlaps({ x: ca.group.position.x, z: ca.group.position.z, yaw: ca.yaw }, { x: cb.group.position.x, z: cb.group.position.z, yaw: cb.yaw })) continue;
      const key = a * 64 + b;
      const prev = lastPair.get(key);
      lastPair.set(key, step);
      const racing = session.cars[a]!.status === "racing" && session.cars[b]!.status === "racing";
      if (session.phase !== "racing" || !racing || (prev !== undefined && step - prev <= 20) || samples[a]!.length === 0) continue;
      const v = classifyContact(samples[a]!, samples[b]!);
      const tag = v.a === "initiated" ? `HIT car ${a} into ${b}` : v.b === "initiated" ? `HIT car ${b} into ${a}` : `touch ${v.a}/${v.b}`;
      console.log(`\n=== ${session.time.toFixed(2)} s: ${tag}, closing ${v.closing.toFixed(1)} m/s`);
      for (const id of [a, b]) {
        const other = id === a ? b : a;
        const h = hist[id]!;
        const o = snapOf[other];
        const me = snapOf[id];
        console.log(` car ${id} (contests car ${other}: ${me && o ? contests(me, o, guardInfo[id]!.risk, lateOf[id]!) : "?"}, risk ${guardInfo[id]!.risk.toFixed(2)}, late ${lateOf[id]!.toFixed(2)})`);
        for (let i = 0; i < h.length; i += Math.round(FRAME_HZ / 4)) {
          const r = h[i]!;
          console.log(`   t-${((h.length - 1 - i) / FRAME_HZ).toFixed(2)} s=${r.s.toFixed(1)} x=${r.x.toFixed(1)} z=${r.z.toFixed(1)} v=${r.speed.toFixed(1)} brain thr ${r.bt.toFixed(2)} brk ${r.bb.toFixed(2)} | final thr ${r.ft.toFixed(2)} brk ${r.fb.toFixed(2)} | need ${r.need.toFixed(2)} push ${r.push.toFixed(2)}`);
        }
      }
    }
  }
  for (const [i, c] of cars.entries()) {
    projectPath(track.path, c.group.position.x, c.group.position.z, hint[i]!, proj);
    hint[i] = proj.k;
    const speed = Math.hypot(c.velocity.x, c.velocity.z);
    const h = hist[i]!;
    h.push({ t: session.time, s: proj.s, x: c.group.position.x, z: c.group.position.z, vx: c.velocity.x, vz: c.velocity.z, yaw: c.yaw, speed, bt: lastTap[i]!.t, bb: lastTap[i]!.b, ft: c.drive.throttle, fb: c.drive.brake, need: guardInfo[i]!.need, push: guardInfo[i]!.push, risk: guardInfo[i]!.risk });
    if (h.length > KEEP) h.shift();
    const sh = samples[i]!;
    sh.push({ x: c.group.position.x, z: c.group.position.z, vx: c.velocity.x, vz: c.velocity.z, yaw: c.yaw, throttle: c.drive.throttle, steer: c.drive.steer, brake: c.drive.brake, bumped: false });
    if (sh.length > 121) sh.shift();
  }
});
const finish = run.session.cars.map((c: any) => c.finishTime ?? c.time ?? null);
console.log(`\n${difficulty} ${n} racers ${laps} laps: finished ${run.session.cars.filter((c) => c.status === "finished").length}, race time ${run.session.time.toFixed(1)} s, wall ${((Date.now() - t0) / 1000).toFixed(0)} s, finish times ${JSON.stringify(finish)}`);
process.exit(0);
