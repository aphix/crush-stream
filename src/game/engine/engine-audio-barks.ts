import type { DogPlacing } from "../ai/civilians/dog-spot.ts";
import { DOG, type DogTable } from "../ai/civilians/dog-table.ts";
import { barksBy, dogSizeOf, DOING } from "../ai/civilians/dog-temper.ts";

/** How high (m) a medium dog's mouth is. */
const MOUTH_M = 0.55;

/** What the feed plays into: `GameAudio`. */
interface BarkSink {
  bark(size: number, x: number, y: number, z: number): void;
}

/** What the feed reads of the crowd (a `CivilianCrowd` has it): its dogs as they are drawn, their table and the crowd's clock. */
type BarkingCity = { readonly dogs: Pick<DogPlacing, "poses" | "doing">; readonly state: { readonly dogs: DogTable }; readonly crowdSeconds: number };

/** The barks of the dogs that are drawn barking, each in the frame its mouth opens (`barksBy`). */
export class BarkFeed {
  /** Per dog, the number of its last bark, -1 for one that was not at it. */
  private seen = new Float64Array(0);

  /** Once a frame with audio on. */
  frame(city: BarkingCity | null, audio: BarkSink): void {
    if (city === null) return;
    const { poses, doing } = city.dogs;
    if (this.seen.length !== poses.count) this.forget(poses.count);
    for (let dog = 0; dog < poses.count; dog++) {
      if (poses.shown[dog] === 0 || (doing[dog] !== DOING.barks && doing[dog] !== DOING.lunges)) {
        this.seen[dog] = -1;
        continue;
      }
      const barks = barksBy(dog, city.crowdSeconds);
      if (barks === this.seen[dog]) continue;
      this.seen[dog] = barks;
      const size = dogSizeOf(city.state.dogs.get(dog, DOG.coat));
      audio.bark(size, poses.x[dog]!, poses.feetY[dog]! + MOUTH_M * size, poses.z[dog]!);
    }
  }

  /** Another city, of `dogs` dogs: none of them has barked yet. */
  private forget(dogs: number): void {
    this.seen = new Float64Array(dogs).fill(-1);
  }
}
