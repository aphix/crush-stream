import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { AT, LOG_SHOWN, SIGN, WALK_SHOWN, type Shown } from "../../ai/civilians/feed-shown.ts";
import { raiseSign } from "../../ai/civilians/feed-signs.ts";
import { SIGN_SPOT, SIGN_SPOTS, SIGNS } from "../../ai/civilians/resident-spine.ts";
import { createCityState } from "../../ai/civilians/society.ts";
import { stubBrowser } from "../../engine/engine-headless.test-util.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { FeedSignArt } from "./feed-sign-art.ts";
import { signStands } from "./feed-sign-stands.ts";

stubBrowser();
const map = buildOpenWorldMap(layOutLots());
const homes = map.places.flatMap((place, index) => (place.kind === PLACE_KIND.home && place.doorNode >= 0 ? [index] : []));
const ROOF_SPOTS: readonly number[] = [SIGN_SPOT.roof, SIGN_SPOT.roofLamp, SIGN_SPOT.roofEdge];
const SPOT_IDS = Object.keys(SIGN_SPOTS) as (keyof typeof SIGN_SPOTS)[];

/** Where the batch draws its visible instances. */
function drawnAt(art: FeedSignArt, instances: number): THREE.Vector3[] {
  const matrix = new THREE.Matrix4();
  const spots: THREE.Vector3[] = [];
  for (let at = 0; at < instances; at++) if (art.mesh.getVisibleAt(at)) spots.push(new THREE.Vector3().setFromMatrixPosition(art.mesh.getMatrixAt(at, matrix)));
  return spots;
}

describe("given every place of the city and every sign an entry puts up there", () => {
  // mutation: sed -i 's/, front: \[-1.1, 0, 0\], kerb: \[1.1, 0, 0\] };/ };/' src/game/present/feed-signs/feed-sign-stands.ts
  it("when its spot is looked up, then each home has a stand for each sign of its people and each place one for whatever happens there", () => {
    const stands = signStands(map.places, []);
    const raises = [...Object.values(LOG_SHOWN), ...Object.values(WALK_SHOWN)].flatMap((row: Shown) => row.signs ?? []);
    const rows = Object.values(SIGNS);
    const missing: string[] = [];
    for (const raise of raises) {
      const { spot, about } = rows[raise.sign]!;
      for (const [index, place] of map.places.entries()) {
        const isTheirs = raise.at === AT.home ? place.kind === PLACE_KIND.home : raise.at === AT.radio ? place.name.startsWith("Dee") : !ROOF_SPOTS.includes(spot) || place.onRowhomeRoof === true;
        if (place.doorNode >= 0 && isTheirs && stands[index]?.spots[SPOT_IDS[spot]!] === undefined) missing.push(`${about} at ${place.name}`);
      }
    }
    expect(missing.slice(0, 5).join("; ")).toBe("");
  });
});

describe("given a city whose first home puts a banner out", () => {
  // mutation: sed -i 's/^const FAR_RANGE = 220;/const FAR_RANGE = 1e6;/' src/game/present/feed-signs/feed-sign-art.ts
  it("when the eye is in its street, then the banner is drawn at that house and nowhere else; from 400 m off it is not drawn, and once its time is up it is gone", () => {
    const state = createCityState(3, map, 60);
    const art = new FeedSignArt(map.places, []);
    const home = homes[0]!;
    const { x, z } = map.places[home]!;
    art.update(state, 10, x, z);
    const standing = art.count;
    expect(standing, "the mast and the coop stand for good").toBe(2);
    raiseSign(state, home, SIGN.welcomeBanner, 10);
    art.update(state, 11, x, z);
    expect(art.count, "one more sign").toBe(standing + 1);
    const near = drawnAt(art, 3).filter((spot) => Math.hypot(spot.x - x, spot.z - z) < 12);
    expect(near, "signs drawn at the house").toHaveLength(1);
    expect(near[0]!.y, "over head height (m)").toBeGreaterThan(3);
    art.update(state, 12, x + 400, z);
    expect(drawnAt(art, 3).filter((spot) => Math.hypot(spot.x - x, spot.z - z) < 12), "from 400 m").toHaveLength(0);
    art.update(state, 10 + 24 * 120, x, z);
    expect(art.count, "a day later").toBe(standing);
    art.dispose();
  });

  // mutation: sed -i 's/this.loud\[made\] = sign === SIGN.party || sign === SIGN.deckLights ? 1 : 0;/this.loud[made] = 1;/' src/game/present/feed-signs/feed-sign-art.ts
  it("when a party is on, then its music is near at the door, half gone eight metres off and silent down the street, and a banner makes none", () => {
    const state = createCityState(3, map, 60);
    const art = new FeedSignArt(map.places, []);
    const home = homes[0]!;
    const stand = signStands(map.places, [])[home]!;
    const evening = ((19 - state.startHour + 24) % 24) * 120;
    raiseSign(state, home, SIGN.welcomeBanner, evening);
    art.update(state, evening, stand.x, stand.z);
    expect(art.music, "a banner").toBe(0);
    raiseSign(state, home, SIGN.party, evening);
    art.update(state, evening, stand.x, stand.z);
    expect(art.music, "at the door").toBeCloseTo(1, 6);
    art.update(state, evening, stand.x + 8, stand.z);
    expect(art.music, "8 m off").toBeCloseTo(0.5, 2);
    art.update(state, evening, stand.x + 80, stand.z);
    expect(art.music, "80 m off").toBe(0);
    art.dispose();
  });

  // mutation: sed -i 's/    if (!this.reach.includes(0)) this.grow();/    if (this.reach.length < 0) this.grow();/' src/game/present/feed-signs/feed-sign-art.ts
  it("when every home puts signs out, then the batch grows and draws them all in one mesh", () => {
    const state = createCityState(3, map, 60);
    const art = new FeedSignArt(map.places, []);
    for (const home of homes) for (const sign of [SIGN.welcomeBanner, SIGN.balloons]) raiseSign(state, home, sign, 0);
    art.update(state, 1, 0, 0);
    expect(art.count).toBe(2 * homes.length + 2);
    expect(art.mesh.instanceCount, "instances").toBe(2 * homes.length + 2);
    art.dispose();
  });
});
