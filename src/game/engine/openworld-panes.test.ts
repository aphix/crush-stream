import { describe, expect, it } from "vitest";
import { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { MINUTES_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import { CivilianRemote } from "../ai/civilians/civilian-remote.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { CRACKS, CrackedPanes } from "./openworld-panes.ts";

const map = buildOpenWorldMap(layOutLots());
const FACE_STREET = 1;

/** The middle of every street window of building `place`. */
function streetPanes(panes: CrackedPanes, place: number): { x: number; y: number; z: number }[] {
  const { x, z, yaw, depth } = map.places[place]!;
  return panes["windows"](place).filter(({ face }) => face === FACE_STREET).map(({ along0, along1, y0, y1 }) => {
    const along = (along0 + along1) / 2;
    return { x: x + (depth / 2) * Math.cos(yaw) + along * Math.sin(yaw), y: (y0 + y1) / 2, z: z - (depth / 2) * Math.sin(yaw) + along * Math.cos(yaw) };
  });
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
    expect(panes.paneAt(glazed, first!.x, 0.05, first!.z), "at the foot of the wall").toBeNull();
    expect(panes.paneAt(glazed, first!.x, first!.y, first!.z), "control: on the pane").not.toBeNull();
    for (let crack = 0; crack <= CRACKS; crack++) panes.crack(10 * crack, 2, 0, 0, 100 + crack);
    panes.tend(200);
    expect(panes.cracked, "at once").toBe(CRACKS);
    expect(panes.crackedAt.includes(100), "the oldest").toBe(false);
  });
});
