import { describe, expect, it } from "vitest";
import { INITIAL_HUD } from "./hud-store.ts";
import { StateLog } from "./state-log.ts";

const EYE = { x: 1.234, y: 2, z: -3.456 };

describe("given the state log of a game that publishes its HUD twenty times a second", () => {
  it("when it has played for five seconds, then there is a row a second with where the camera was and what the HUD said", () => {
    const log = new StateLog();
    for (let frame = 0; frame < 100; frame++) log.note(frame / 20, EYE, { ...INITIAL_HUD, fps: frame, bust: frame >= 60 ? { cops: 2, hold: 0, left: 0 } : null });
    expect(log.rows.map(({ at }) => at).join(), "the rows' seconds").toBe("0,1,2,3,4");
    expect(log.rows.map(({ bust }) => bust?.cops ?? 0).join(), "cops after him").toBe("0,0,0,2,2");
    expect(log.rows[1]!.fps, "the HUD of that very moment").toBe(20);
    expect(log.rows[0]!.eye.join(), "to the centimetre").toBe("1.23,2,-3.46");
  });

  it("when it has played for an hour, then the last minute and a half is kept, oldest first", () => {
    const log = new StateLog();
    for (let second = 0; second < 3600; second++) log.note(second, EYE, INITIAL_HUD);
    expect(log.rows, "rows").toHaveLength(90);
    expect([log.rows[0]!.at, log.rows.at(-1)!.at].join(), "from, to").toBe("3510,3599");
  });
});
