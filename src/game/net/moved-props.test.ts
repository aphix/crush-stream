import { describe, expect, it } from "vitest";
import { MAX_CARS } from "../scenes/fleet.ts";
import { Reader, Writer } from "./codec.ts";
import { MOVED, MOVED_POSE, MovedProps, readMovedProps } from "./moved-props.ts";

/** Where a row's bytes are after the count: its holder, its turn. */
const WHO_AT = 3;
const TURN_AT = 17;

/** Placement 300 let go of a second time by a throw, and 7 in car 2's player's hands. */
function table(): MovedProps {
  const moved = new MovedProps();
  const thrown = moved.add(300);
  moved.who[thrown] = MOVED.loose;
  moved.releases[thrown] = 2;
  moved.pose.set([12.34, 1.1, -56.78, 0, Math.SQRT1_2, 0, Math.SQRT1_2], MOVED_POSE * thrown);
  moved.vel.set([8, 2, -0.5], 3 * thrown);
  moved.who[moved.add(7)] = 2;
  return moved;
}

function sent(moved: MovedProps): Uint8Array {
  const w = new Writer();
  moved.write(w);
  return w.done().slice();
}

const read = (bytes: Uint8Array): MovedProps => readMovedProps(new Reader().reset(bytes));

describe("given the host's table of a bin thrown and one in a player's hands", () => {
  it("when it is sent and read, then who has which, the releases, the place to a centimetre, the velocity and the turn to a degree read back", () => {
    const back = read(sent(table()));
    expect([back.count, back.prop[0], back.prop[1]], "rows and their placements").toEqual([2, 300, 7]);
    expect([back.who[0], back.who[1], back.releases[0]], "holders; releases").toEqual([MOVED.loose, 2, 2]);
    expect(Math.hypot(back.pose[0]! - 12.34, back.pose[1]! - 1.1, back.pose[2]! + 56.78), "its place (m)").toBeLessThan(0.01);
    expect(Math.hypot(back.vel[0]! - 8, back.vel[1]! - 2, back.vel[2]! + 0.5), "its velocity (m/s)").toBeLessThan(0.01);
    const turn = 2 * Math.atan2(back.pose[4]!, back.pose[6]!);
    expect(Math.abs(turn - Math.PI / 2), "its turn (rad)").toBeLessThan(Math.PI / 180);
  });

  const good = sent(table());
  const withByte = (at: number, value: number): Uint8Array => {
    const bytes = good.slice();
    bytes[at] = value;
    return bytes;
  };
  const refused = [
    { it: "names more rows than the table has", bytes: withByte(0, 65) },
    { it: "names a holder no room seats", bytes: withByte(WHO_AT, MAX_CARS) },
    { it: "has a turn that is none", bytes: withByte(TURN_AT, 255) },
    { it: "is cut short", bytes: good.slice(0, -1) },
  ];
  for (const { it: what, bytes } of refused) {
    it(`when the message ${what}, then it is refused`, () => {
      expect(() => read(bytes)).toThrow(RangeError);
    });
  }
});

describe("given a table with no row left", () => {
  it("when one more bin moves, then the oldest in nobody's hands is forgotten and the held one is kept", () => {
    const moved = new MovedProps();
    while (!moved.full) moved.add(moved.count);
    moved.who[0] = 3;
    const { count } = moved;
    moved.add(1000);
    expect([moved.count, moved.find(0), moved.find(1), moved.find(1000)], "rows; the held one's, the oldest one's and the new one's").toEqual([count, 0, -1, count - 1]);
    expect(moved.heldBy(3), "the row car 3's player holds").toBe(0);
  });
});
