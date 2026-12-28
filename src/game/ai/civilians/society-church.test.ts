import { beforeAll, describe, expect, it } from "vitest";
import { BED_STRIDE, SEAT_STRIDE } from "../../world/openworld/walk-graph.ts";
import { cityOf } from "./busy-city.test-util.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { DECISION_HZ, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { holdFuneral } from "./society-funerals.ts";

const SECONDS = 1.6 * 1440;
/** One who dies on the first morning, with a family to mourn her. */
const DEAD = 60;
const DIES_AT = 200;
/** How near (m) the middle of a bed or a chair somebody in it is drawn. */
const IN_IT = 0.35;

type Seen = { pews: Set<number>; atAltar: number; daySteps: number; inBed: Set<number>; bedsMissed: number; atTable: number; satAtService: Set<number>; toGrave: Set<number>; toGraveFromChurch: Set<number> };

/** What is seen of the church and the shelter over a day and a half of a city of 300. */
function watch(crowd: CivilianCrowd): Seen {
  const { state, poses } = crowd;
  const places = state.map.places;
  const church = places.findIndex((place) => place.interior === "church");
  const { beds } = places[state.index.shelter]!;
  const posts = places[church]!.posts!;
  const graveyard = state.index.placeByName.get(PLACE_NAMES.graveyard)!;
  const seen: Seen = { pews: new Set(), atAltar: 0, daySteps: 0, inBed: new Set(), bedsMissed: 0, atTable: 0, satAtService: new Set(), toGrave: new Set(), toGraveFromChurch: new Set() };
  let isDead = false;
  for (let second = 1; second < SECONDS; second++) {
    crowd.step(second, [], true);
    crowd.takeStrikes();
    if (!isDead && second > DIES_AT) {
      holdFuneral(state, DEAD, state.nextTick);
      isDead = true;
    }
    const hour = hourOfDay(second * DECISION_HZ, state.startHour);
    const isDay = hour >= 9 && hour < 17;
    if (isDay) seen.daySteps++;
    let priest = false;
    for (let resident = 0; resident < state.capacity; resident++) {
      const row = resident * RESIDENT_INT_STRIDE;
      if (state.ints[row + RESIDENT_INT.alive] === 0 || state.ints[row + RESIDENT_INT.species] !== SPECIES.person) continue;
      const at = state.ints[row + RESIDENT_INT.place]!;
      const purpose = state.ints[row + RESIDENT_INT.legPurpose]!;
      const isSitting = poses.activity[resident] === ACTIVITY.sit;
      if (at === church && poses.shown[resident] === 1) {
        if (isSitting) seen.pews.add(state.ints[row + RESIDENT_INT.seat]!);
        if (isSitting && purpose === PURPOSE.service) seen.satAtService.add(resident);
        if (Math.abs(poses.x[resident]! - posts[0]!) < IN_IT && Math.abs(poses.z[resident]! - posts[1]!) < IN_IT) priest = true;
      }
      if (purpose === PURPOSE.funeral && at === graveyard) {
        seen.toGrave.add(resident);
        if (state.ints[row + RESIDENT_INT.fromPlace] === church) seen.toGraveFromChurch.add(resident);
      }
      if (state.ints[row + RESIDENT_INT.home] !== state.index.shelter || poses.abed[resident] === 0) continue;
      if (isSitting) seen.atTable++;
      if (poses.activity[resident] !== ACTIVITY.asleep) continue;
      const bed = state.ints[row + RESIDENT_INT.bed]! * BED_STRIDE;
      if (Math.abs(poses.x[resident]! - beds![bed]!) < IN_IT && Math.abs(poses.z[resident]! - beds![bed + 1]!) < IN_IT) seen.inBed.add(resident);
      else seen.bedsMissed++;
    }
    if (isDay && priest) seen.atAltar++;
  }
  return seen;
}

describe("given a city of 300 with a church, its shelter and a death on the first morning", () => {
  let crowd: CivilianCrowd;
  let seen: Seen;
  beforeAll(() => {
    crowd = cityOf(300, 1);
    crowd.step(0, [], true);
    seen = watch(crowd);
  });

  // mutation: sed -i 's/ hours: \[7, 20\], seated: true, counter: false },/ hours: [7, 20], seated: false, counter: false },/' src/game/ai/civilians/resident-spine.ts
  it("when a day and a half goes by, then people sit in a good share of the pews, and by day somebody stands at the altar most of the time", () => {
    const pews = crowd.state.map.places.find((place) => place.interior === "church")!.seats!.length / SEAT_STRIDE;
    expect(seen.pews.size, `pews sat in, of ${pews}`).toBeGreaterThan(pews / 4);
    expect(seen.atAltar / seen.daySteps, "the share of the day somebody is at the altar").toBeGreaterThan(0.6);
  });

  // mutation: sed -i 's/plan.kind === "rowhome" || plan.kind === "shelter" ? bedRows/plan.kind === "rowhome" ? bedRows/' src/game/world/openworld/interior-plan.ts
  it("when the ones with no home sleep and eat at the shelter, then they are drawn in its beds, each in his own, and at its table", () => {
    expect(seen.inBed.size, "people seen in a bed").toBeGreaterThan(3);
    expect(seen.bedsMissed, "steps somebody slept beside his bed").toBe(0);
    expect(seen.atTable, "steps somebody ate at the table").toBeGreaterThan(20);
  });

  // mutation: sed -i 's/^  if (serviceLeaveTick(state, resident, current, tick) !== NEVER_TICK) {/  if (false) {/' src/game/ai/civilians/society-duties.ts
  it("when there is a funeral, then most of those who go to the grave sat through the service in church first and walk there from it", () => {
    expect(seen.toGrave.size, "control: people at the grave").toBeGreaterThan(3);
    expect(seen.toGraveFromChurch.size / seen.toGrave.size, "the share who came from church").toBeGreaterThan(0.5);
    expect(seen.satAtService.size, "people who sat through a service").toBeGreaterThan(2);
  });
});
