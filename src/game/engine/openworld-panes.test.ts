import { describe, expect, it } from "vitest";
import { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { MINUTES_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import { CivilianRemote } from "../ai/civilians/civilian-remote.ts";
import { LookRay, type Meeting, placeMet } from "../ai/civilians/civilian-look.ts";
import { layOutLots, wingOf } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { CRACKS, CrackedPanes } from "./openworld-panes.ts";

const lots = layOutLots();
const map = buildOpenWorldMap(lots);

type Middle = { x: number; y: number; z: number; outX: number; outZ: number };
/** The middle of every window of building `place`, and the way it looks out. */
function middles(panes: CrackedPanes, place: number): Middle[] {
  const all = panes.glazing.middlesOf(place);
  return Array.from({ length: all.length / 5 }, (_, at) => ({ x: all[5 * at]!, y: all[5 * at + 1]!, z: all[5 * at + 2]!, outX: all[5 * at + 3]!, outZ: all[5 * at + 4]! }));
}
/** Those of them in its street wall. */
const streetPanes = (panes: CrackedPanes, place: number): Middle[] => middles(panes, place).filter(({ outX, outZ }) => outX * Math.cos(map.places[place]!.yaw) - outZ * Math.sin(map.places[place]!.yaw) > 0.99);

const wall: Meeting = { index: -1, along: Infinity };
/** What a shot from (x, z) along the level unit (dirX, dirZ), `y` m up, meets within `reach` m: how far off, and the point. */
function shotMeets(panes: CrackedPanes, x: number, y: number, z: number, dirX: number, dirZ: number, reach: number): { place: number; along: number; x: number; z: number } {
  const ray = Object.assign(new LookRay(), { eyeX: x, eyeY: y, eyeZ: z, dirX, dirY: 0, dirZ });
  panes.glazing.meet(ray, reach, placeMet(map, ray, reach, wall, true));
  return { place: wall.index, along: wall.along, x: x + wall.along * dirX, z: z + wall.along * dirZ };
}

describe("given the windows of the city's houses and shops", () => {
  const glazed = map.places.findIndex((place, at) => place.interior !== undefined && place.host === undefined && place.doorNode >= 0 && streetPanes(new CrackedPanes(map.places), at).length > 2);

  it("when a host tells of a pane that was struck, then a guest has the same pane cracked, looking out over the street, and a glazier has been a game day later", () => {
    const host = new CivilianCrowd(map, 7, 60, CivilianRemote.open((error) => { throw error; }), true);
    host.step(5, [], true);
    const guest = new CrackedPanes(map.places);
    const struck = streetPanes(guest, glazed)[0]!;
    expect(host.raisePane(Math.round(struck.y * 100), struck.x, struck.z), "the host's word").toBe(true);
    guest.hear(host.eventLog());
    guest.hear(host.eventLog());
    guest.tend(6);
    expect(guest.cracked, "panes cracked").toBe(1);
    const at = guest.crackedAt.findIndex((second) => second === 5);
    const { x, z } = map.places[glazed]!;
    expect(Math.hypot(guest.crackAt[3 * at]! - struck.x, guest.crackAt[3 * at + 1]! - struck.y, guest.crackAt[3 * at + 2]! - struck.z), "m from where it was struck").toBeLessThan(0.1);
    expect(Math.sin(guest.crackYaw[at]!) * (struck.x - x) + Math.cos(guest.crackYaw[at]!) * (struck.z - z), "it looks away from the house").toBeGreaterThan(0);
    guest.tend(5 + MINUTES_PER_GAME_DAY + 1);
    expect(guest.cracked, "a day later").toBe(0);
  });

  it("when a wall between two windows is struck, then there is no pane; when more are cracked than there is room for, then the oldest goes", () => {
    const panes = new CrackedPanes(map.places);
    const [first] = streetPanes(panes, glazed);
    expect(panes.isPane(glazed, first!.x, 0.05, first!.z), "at the foot of the wall").toBe(false);
    expect(panes.isPane(glazed, first!.x, first!.y, first!.z), "control: on the pane").toBe(true);
    for (let crack = 0; crack <= CRACKS; crack++) panes.crack(10 * crack, 2, 0, 0, 100 + crack);
    panes.tend(200);
    expect(panes.cracked, "at once").toBe(CRACKS);
    expect(panes.crackedAt.includes(100), "the oldest").toBe(false);
  });

  it("when every window of the city's houses, shops, wings, church and lofts is shot at from three meters before it, then each that nothing stands before cracks, on its own plane", () => {
    const panes = new CrackedPanes(map.places);
    const seen = { open: 0, hidden: 0, doorways: 0, whole: [] as string[] };
    const kinds = new Set<string>();
    for (const [place, { name, style, doorNode, host }] of map.places.slice(0, lots.backdropStart).entries()) {
      if (doorNode < 0 || host !== undefined || style === "") continue;
      for (const { x, y, z, outX, outZ } of middles(panes, place)) {
        const met = shotMeets(panes, x + 3 * outX, y, z + 3 * outZ, -outX, -outZ, 4);
        // Its own bay or wing, or the house next door, is in the way: nobody sees that one. And where a door stands, its opening is cut out of the wall: the shot goes through.
        if (met.along < 2.7 || (met.place >= 0 && met.place !== place)) {
          seen.hidden++;
          continue;
        }
        if (met.place < 0) {
          seen.doorways++;
          continue;
        }
        seen.open++;
        kinds.add(style);
        panes.crackedAt.fill(-Infinity);
        const isCracked = met.place === place && panes.crackAtWall(place, met.x, y, met.z, 100);
        const at = panes.crackedAt.indexOf(100);
        const off = isCracked ? Math.hypot(panes.crackAt[3 * at]! - x, panes.crackAt[3 * at + 1]! - y, panes.crackAt[3 * at + 2]! - z) : Infinity;
        if (off > 0.05) seen.whole.push(`${name} ${x.toFixed(1)} ${y.toFixed(1)} ${z.toFixed(1)}`);
      }
    }
    expect(seen.whole.length, `of ${seen.open} windows (${seen.hidden} hidden, ${seen.doorways} in doorways) these stayed whole: ${seen.whole.slice(0, 5).join("; ")}`).toBe(0);
    expect(seen.open, "control: windows shot at").toBeGreaterThan(9000);
    expect(seen.doorways / seen.open, "control: share in doorways").toBeLessThan(0.02);
    expect([kinds.has("church"), kinds.has("infill"), kinds.has("office")], "control: the church, the lofts and the offices among them").toEqual([true, true, true]);
  });

  it("when somebody in a house shoots out through its bay, then the bay's window cracks and not the wall behind it", () => {
    const panes = new CrackedPanes(map.places);
    const home = map.places.findIndex((place) => place.interior === "rowhome" && place.doorNode >= 0 && place.host === undefined);
    // The bay's front window on the ground floor stands farthest out of all.
    const [bay] = streetPanes(panes, home).sort((a, b) => (b.x - a.x) * a.outX + (b.z - a.z) * a.outZ || a.y - b.y);
    const met = shotMeets(panes, bay!.x - 3 * bay!.outX, bay!.y, bay!.z - 3 * bay!.outZ, bay!.outX, bay!.outZ, 20);
    expect(met.along, "m to what the shot meets").toBeCloseTo(3, 1);
    expect(panes.crackAtWall(home, met.x, bay!.y, met.z, 100), "it cracks").toBe(true);
  });

  it("when the wings behind the houses are laid out, then each stands where the layout has it, as high", () => {
    const wings = map.places.filter(({ wing, doorNode, host }) => wing !== undefined && doorNode >= 0 && host === undefined);
    const built = lots.buildings.filter(({ annex }) => annex === true);
    const strays = wings.filter((place) => {
      const { deep, across, height } = wingOf(place, place.wing!);
      const x = place.x + deep * Math.cos(place.yaw) + across * Math.sin(place.yaw);
      const z = place.z - deep * Math.sin(place.yaw) + across * Math.cos(place.yaw);
      return !built.some((wing) => Math.hypot(wing.x - x, wing.z - z, wing.height - height) < 1e-6);
    });
    expect(wings.length, "control: wings").toBeGreaterThan(50);
    expect(strays.map(({ name }) => name)).toEqual([]);
  });
});
