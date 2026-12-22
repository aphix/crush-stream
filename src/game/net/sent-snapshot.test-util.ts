import type { DeformableCar } from "../vehicle/car.ts";
import { carLayout, readCarPose } from "./car-pose.ts";
import { ensureFrames, makeSnapshot, Reader, readSnapshot, type Snapshot, writeSnapshot, Writer } from "./codec.ts";

/** The snapshot at host time `time` (s) of `count` cars, every one of them as `host` stands, after a trip through the wire, a wreck section on each that is not whole as `NetPlay.hostFrame` puts it. */
export function sentAll(host: DeformableCar, count: number, time: number): Snapshot {
  const layout = carLayout(host);
  const out = makeSnapshot();
  ensureFrames(out, count, layout);
  out.count = count;
  out.time = time;
  for (const f of out.cars) {
    readCarPose(host, f);
    f.wreck = f.marked;
    if (!f.wreck) continue;
    host.deform.readNetState(f.deform);
    host.readPartNetState(f.parts);
  }
  const w = new Writer();
  writeSnapshot(w, out, layout);
  const got = makeSnapshot();
  readSnapshot(new Reader().reset(w.done()), got, layout);
  return got;
}

/** The game `drawSnapshots` draws for, with nothing to vaporize or clear. */
export const NO_GAME = { setVaporized: () => {}, clearScene: () => {} };
