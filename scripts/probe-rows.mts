import { RaceBrain } from "../src/game/ai/race-ai.ts";
import { blankAiCar, type AiCar } from "../src/game/ai/derby-ai.ts";
import { Track } from "../src/game/world/track.ts";
import { TRACKS } from "../src/game/world/tracks/index.ts";
import { parseTrack } from "../src/game/world/track-schema.ts";
import { DT } from "../src/game/vehicle/test-support.ts";

const figure8 = new Track(TRACKS.find((j) => parseTrack(j).id === "figure-8")!);
const oval = new Track(TRACKS[0]!);
const onRoad = (track: Track, id: number, s: number, off: number, v: number): AiCar => {
  const p = track.pointAt(s, { x: 0, y: 0, z: 0, tx: 0, tz: 1, half: 0 });
  return { ...blankAiCar(id), x: p.x + off * p.tz, z: p.z - off * p.tx, yaw: Math.atan2(p.tx, p.tz), vx: p.tx * v, vz: p.tz * v };
};
const follows = (a: number, b: number): [number, number] => {
  const brain = new RaceBrain(figure8, 2);
  const arms = Reflect.get(brain, "crossS") as Float64Array;
  const cars = [onRoad(figure8, 0, arms[0]! - a, 0, 30), onRoad(figure8, 1, arms[1]! - b, 0, 30)];
  for (let step = 0; step < 40; step++) for (const car of cars) brain.think(car, cars, { next: 1, lap: 0 }, DT);
  const pf = Reflect.get(brain, "planFollow") as Float64Array;
  return [pf[0]!, pf[1]!];
};
console.log("arms", Array.from(Reflect.get(new RaceBrain(figure8, 2), "crossS") as Float64Array), "oval", (Reflect.get(new RaceBrain(oval, 2), "crossS") as Float64Array).length);
for (const [a, b] of [[50, 50], [59, 50], [75, 30], [105, 30]] as const) console.log(a, b, follows(a, b));
process.exit(0);
