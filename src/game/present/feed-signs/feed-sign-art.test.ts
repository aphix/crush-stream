import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { AT, LOG_SHOWN, SIGN, WALK_SHOWN, type Shown } from "../../ai/civilians/feed-shown.ts";
import { raiseSign } from "../../ai/civilians/feed-signs.ts";
import { SIGN_SPOT, SIGN_SPOTS, SIGNS } from "../../ai/civilians/resident-spine.ts";
import { createCityState } from "../../ai/civilians/society.ts";
import { NEED, PURPOSE, TICKS_PER_GAME_HOUR } from "../../ai/civilians/civilian-constants.ts";
import { stageResident } from "../../ai/civilians/society.test-util.ts";
import { stubBrowser } from "../../engine/engine-headless.test-util.ts";
import { CHANNEL } from "../../world/openworld/screens.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { SECTOR } from "../../world/openworld/walk-graph.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { frontWallRoom, isBusiness, onFrontFace, SHOP_SIGN } from "../openworld-shop-signs.ts";
import { FeedSignArt } from "./feed-sign-art.ts";
import { buildLitBulbShape, buildSignShape } from "./feed-sign-shapes.ts";
import { signStands } from "./feed-sign-stands.ts";

stubBrowser();
const map = buildOpenWorldMap(layOutLots());
const homes = map.places.flatMap((place, index) => (place.kind === PLACE_KIND.home && place.doorNode >= 0 ? [index] : []));
const ROOF_SPOTS: readonly number[] = [SIGN_SPOT.roof, SIGN_SPOT.roofLamp, SIGN_SPOT.roofEdge];
const SPOT_IDS = Object.keys(SIGN_SPOTS) as (keyof typeof SIGN_SPOTS)[];

/** The heights (m) of the corners drawn within `reach` m of (x, z). */
function heightsDrawnAt(art: FeedSignArt, x: number, z: number, reach: number): number[] {
  const { drawRange } = art.mesh.geometry;
  const position = art.mesh.geometry.getAttribute("position");
  const heights: number[] = [];
  for (let corner = 0; corner < drawRange.count; corner++) if (Math.hypot(position.getX(corner) - x, position.getZ(corner) - z) < reach) heights.push(position.getY(corner));
  return heights;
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

describe("given the flats and trades in the shops' buildings", () => {
  const state = createCityState(3, map, 60);
  const stands = signStands(map.places, []);
  const rows = Object.values(SIGNS);
  const hosted = map.places.flatMap((place, index) => (place.host !== undefined && isBusiness(map.places[place.host]!) && stands[index] !== null ? [index] : []));
  const signOf = (place: number, spot: number): number => state.signOf[place * SPOT_IDS.length + spot]!;
  /** What an entry can put up at `place`. */
  const comesTo = (place: number): readonly number[] =>
    [...Object.values(LOG_SHOWN), ...Object.values(WALK_SHOWN)].flatMap((row: Shown) => row.signs ?? []).filter(({ at }) => (at === AT.home ? map.places[place]!.kind === PLACE_KIND.home : at !== AT.radio)).map(({ sign }) => sign);

  // mutation: sed -i 's/^  if (hours !== 0 \&\& state.signUntil\[slot\] === NEVER_TICK) return;$//' src/game/ai/civilians/feed-signs.ts
  it("when everything that can happen there puts its sign up, then what stands for good, the club's neon and rope, the red lamp, is still up", () => {
    const standing = hosted.flatMap((place) => SPOT_IDS.flatMap((id, spot) => (signOf(place, spot) === SIGN.none ? [] : [`${place} ${id} ${signOf(place, spot)}`])));
    expect(standing.length, "control: what stands there").toBeGreaterThan(2);
    for (const place of hosted) for (const sign of comesTo(place)) raiseSign(state, place, sign, 10);
    const now = new Set(hosted.flatMap((place) => SPOT_IDS.map((id, spot) => `${place} ${id} ${signOf(place, spot)}`)));
    expect(standing.filter((sign) => !now.has(sign)).join("; "), "taken down for good").toBe("");
  });

  // mutation: sed -i 's/^const BESIDE_SIDE_DOOR = -0.64;/const BESIDE_SIDE_DOOR = 0;/' src/game/present/feed-signs/feed-sign-stands.ts
  it("when a notice about the rent comes to a flat, then it hangs on the wall beside that door, clear of the leaf, which swings", () => {
    const fresh = createCityState(3, map, 60);
    const flats = hosted.filter((place) => map.places[place]!.sector === SECTOR.residential);
    expect(flats.length, "control: flats over shops").toBeGreaterThan(20);
    for (const flat of flats) {
      raiseSign(fresh, flat, SIGN.rentDue, 20);
      expect(fresh.signOf[flat * SPOT_IDS.length + SIGN_SPOT.door], "by the door").toBe(SIGN.rentDue);
      const { x, z, yaw, spots } = stands[flat]!;
      const { doorX, doorZ, name } = map.places[flat]!;
      const leaf = (doorX - x) * -Math.sin(yaw) - (doorZ - z) * Math.cos(yaw);
      expect(Math.abs(spots.door![0] - leaf), `${name}: beside the middle of its door (m)`).toBeGreaterThan(0.6);
    }
  });

  // mutation: sed -i 's/^    if (isBusiness(building)) stand.spots = clearOfBoard(.*$//' src/game/present/feed-signs/feed-sign-stands.ts
  it("when each sign's outline is held against the name board of the building it hangs on, then none reaches into it", () => {
    const fresh = createCityState(3, map, 60);
    const covered = hosted.flatMap((place) => {
      const building = map.places[map.places[place]!.host!]!;
      // A door in a side wall has no board over it.
      if (map.places[place]!.yaw !== building.yaw) return [];
      const { x, z, yaw, spots } = stands[place]!;
      const half = Math.min(frontWallRoom(building), 10.6) / 2;
      const board = onFrontFace(building, 2 * half, SHOP_SIGN.standoff);
      const middle = (board.x - x) * Math.cos(yaw) - (board.z - z) * Math.sin(yaw);
      const standing = SPOT_IDS.map((_, spot) => fresh.signOf[place * SPOT_IDS.length + spot]!);
      const hung = [...standing.filter((sign) => sign !== SIGN.none), ...comesTo(place).filter((sign) => standing[rows[sign]!.spot] === SIGN.none)];
      return hung.flatMap((sign) => {
        const id = Object.keys(SIGNS)[sign]! as Parameters<typeof buildSignShape>[0];
        const at = spots[SPOT_IDS[rows[sign]!.spot]!];
        if (at === undefined) return [];
        const outline = new THREE.Box3();
        for (const { geometry } of buildSignShape(id).pieces.map(([geometry]) => ({ geometry }))) outline.union(geometry.computeBoundingBox() ?? geometry.boundingBox!);
        const clear = at[1] + outline.max.y <= SHOP_SIGN.bottom + 0.01 || at[1] + outline.min.y >= SHOP_SIGN.bottom + SHOP_SIGN.height - 0.01 || at[0] + outline.max.x <= middle - half || at[0] + outline.min.x >= middle + half;
        return clear ? [] : [`${id} of ${map.places[place]!.name} on ${building.name}`];
      });
    });
    expect(covered.join("; ")).toBe("");
  });
});

describe("given the pirate radio's mast with its work lamp, its host at home on the roof", () => {
  const state = createCityState(3, map, 60);
  const dee = state.cast.findIndex(({ member }) => member.trait === "radio");
  const home = state.cast[dee]!.home;
  const { x, z } = map.places[home]!;
  const [chairX, chairZ, , , roof] = map.places[home]!.roofSpots!;
  const bulb = buildLitBulbShape().corners;
  const cornersAtHome = (art: FeedSignArt): number => heightsDrawnAt(art, x, z, 12).length;
  const tickAtHour = (hour: number): number => ((hour - state.startHour + 24) % 24) * TICKS_PER_GAME_HOUR + 24 * TICKS_PER_GAME_HOUR;

  /** The host up for her show if `place` is her own, else in at somebody's. */
  function seat(place: number, tick: number): void {
    stageResident(state, dee, { place, home, tick, purpose: place === home ? PURPOSE.midnightShow : NEED.social });
  }

  /** Whether the lamp is lit at `hour` for an eye `off` m down the street while the host is in at `place`, and the corners drawn at her house. */
  function lampAt(hour: number, place: number, off = 0): { isLit: boolean; corners: number } {
    const tick = tickAtHour(hour);
    seat(place, tick);
    const art = new FeedSignArt(map.places, []);
    // The mast is packed in the first frame, and its lamp is lit in the next.
    for (let frame = 0; frame < 2; frame++) art.update(state, tick, x + off, z);
    const seen = { isLit: art.workLamp.isLit, corners: cornersAtHome(art) };
    if (seen.isLit) {
      expect(Math.hypot(art.workLamp.x - chairX!, art.workLamp.z - chairZ!), "from her chair to the light (m)").toBeLessThan(2.5);
      expect(art.workLamp.y - roof!, "the light over the roof (m)").toBeGreaterThan(1.5);
      expect(art.workLamp.y - roof!, "the light over the roof (m)").toBeLessThan(2);
    }
    art.dispose();
    return seen;
  }

  // mutation: sed -i 's/^  if (hour < RADIO_HOUR || hour >= RADIO_HOUR + ON_AIR_HOURS || /  if (/' src/game/ai/civilians/society-awake.ts
  it("when the night goes by, then the lamp is lit over her chair from midnight to three and dark before and after, its bulb drawn only while it is lit", () => {
    const dark = lampAt(23.9, home);
    expect(dark.isLit, "at 23:54").toBe(false);
    for (const hour of [0, 0.7, 2.9]) {
      const lit = lampAt(hour, home);
      expect(lit.isLit, `at ${hour} h`).toBe(true);
      expect(lit.corners - dark.corners, `at ${hour} h, corners more: the bulb`).toBe(bulb);
    }
    const after = lampAt(3.1, home);
    expect(after.isLit, "at 3:06").toBe(false);
    expect(after.corners, "at 3:06, corners").toBe(dark.corners);
  });

  // mutation: sed -i 's/^    if (state.ints\[base + RESIDENT_INT.legPurpose\] === PURPOSE.midnightShow \&\& /    if (/' src/game/ai/civilians/society-awake.ts
  it("when she is elsewhere in the hours of her show, or the eye is too far off for the mast to be drawn, then the lamp is dark", () => {
    expect(lampAt(0.7, homes.find((place) => place !== home)!).isLit, "she is at another house").toBe(false);
    expect(lampAt(0.7, home, 400).isLit, "from 400 m").toBe(false);
    expect(lampAt(0.7, home).isLit, "control: at home, seen from her street").toBe(true);
  });

  // mutation: sed -i 's/^    this.signs.remove(this.packedBulb);$//' src/game/present/feed-signs/feed-sign-art.ts
  it("when her show ends before the same eyes, then the bulb is taken out of the mesh", () => {
    const art = new FeedSignArt(map.places, []);
    const tick = tickAtHour(2.9);
    seat(home, tick);
    for (let frame = 0; frame < 2; frame++) art.update(state, tick, x, z);
    const lit = cornersAtHome(art);
    expect(art.workLamp.isLit, "control: lit at 2:54").toBe(true);
    art.update(state, tickAtHour(3.1), x, z);
    expect(art.workLamp.isLit, "at 3:06").toBe(false);
    expect(lit - cornersAtHome(art), "corners fewer: the bulb").toBe(bulb);
    art.dispose();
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
    // The mast, the coop, the shelter's board and the studio's window; the club's neon and the red lamp are out by day, and no street door is a sign.
    expect(standing, "what stands for good").toBe(2 + 1 + 1);
    const before = art.mesh.geometry.drawRange.count;
    raiseSign(state, home, SIGN.welcomeBanner, 10);
    art.update(state, 11, x, z);
    expect(art.count, "one more sign").toBe(standing + 1);
    const { corners } = buildSignShape("welcomeBanner");
    const heights = heightsDrawnAt(art, x, z, 12);
    expect(heights.length, "corners drawn at the house: the banner's").toBe(corners);
    expect(art.mesh.geometry.drawRange.count - before, "corners more in all: nowhere else").toBe(corners);
    expect(Math.min(...heights), "over head height (m)").toBeGreaterThan(3);
    art.update(state, 12, x + 400, z);
    expect(heightsDrawnAt(art, x, z, 12), "from 400 m").toHaveLength(0);
    art.update(state, 10 + 24 * 120, x, z);
    expect(art.count, "a day later").toBe(standing);
    art.dispose();
  });

  // mutation: sed -i 's/^      const loud = MUSIC_OF\[sign\];/      const loud = 1;/' src/game/present/feed-signs/feed-sign-art.ts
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

  // mutation: sed -i 's/^const NEAR_RANGE = 70;/const NEAR_RANGE = 7;/' src/game/present/feed-signs/feed-sign-art.ts
  it("when every home puts signs out, then one mesh draws, in one range, every banner within 220 m of the eye and every bunch of balloons within 70 m; when the eye leaves for good it draws nothing", () => {
    const state = createCityState(3, map, 60);
    const art = new FeedSignArt(map.places, []);
    const houses = homes.filter((home) => map.places[home]!.host === undefined);
    const { x, z } = map.places[houses[0]!]!;
    art.update(state, 1, x, z);
    const standing = art.count;
    const standingCorners = art.mesh.geometry.drawRange.count;
    for (const home of houses) for (const sign of [SIGN.welcomeBanner, SIGN.balloons]) raiseSign(state, home, sign, 1);
    art.update(state, 2, x, z);
    expect(art.count, "signs up in the city").toBe(2 * houses.length + standing);
    const stands = signStands(map.places, []);
    const within = (places: readonly number[], reach: number): number => places.filter((place) => Math.hypot(stands[place]!.x - x, stands[place]!.z - z) < reach).length;
    expect(within(houses, 70), "control: some homes are near").toBeGreaterThan(5);
    expect(within(houses, 220), "control: and some are far").toBeLessThan(houses.length);
    const corners = standingCorners + within(houses, 220) * buildSignShape("welcomeBanner").corners + within(houses, 70) * buildSignShape("balloons").corners;
    expect(art.mesh.geometry.drawRange.count, "corners in the one range").toBe(corners);
    art.update(state, 3, x + 4000, z);
    expect(art.mesh.geometry.drawRange.count, "from 4 km").toBe(0);
    art.dispose();
  });
});

describe("given a home with a night of video games on", () => {
  it("when it is looked at from the street, then the light on its blind is that of the game that is played", () => {
    const home = homes.find((place) => map.places[place]!.interior === "rowhome")!;
    const { doorX, doorZ } = map.places[home]!;
    const lightOf = (channel: number): string => {
      const state = createCityState(3, map, 60);
      const art = new FeedSignArt(map.places, []);
      const evening = (((20 - state.startHour + 24) % 24) + 0.5) * TICKS_PER_GAME_HOUR;
      raiseSign(state, home, SIGN.blueFlicker, evening);
      art.update(state, evening, doorX, doorZ, Array.from(map.places, () => channel));
      const color = art.mesh.geometry.getAttribute("color");
      const light = art.mesh.geometry.getAttribute("light");
      const corner = Array.from({ length: art.mesh.geometry.drawRange.count }, (_, at) => at).find((at) => light.getW(at) === 1)!;
      const rgb = [color.getX(corner), color.getY(corner), color.getZ(corner)];
      art.dispose();
      return rgb.map((part) => part.toFixed(2)).join();
    };
    const [racer, jumper] = [lightOf(CHANNEL.racer), lightOf(CHANNEL.jumper)].map((rgb) => rgb.split(",").map(Number));
    expect(racer![2]! > racer![1]!, "a road into the sunset: violet").toBe(true);
    expect(jumper![1]! > jumper![2]!, "a robot under a green sky: green").toBe(true);
  });
});
