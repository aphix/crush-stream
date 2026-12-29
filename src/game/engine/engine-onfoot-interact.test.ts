import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { WORLD } from "../contact/tether.ts";
import { fieldOff } from "../kernel/compare-arrays.test-util.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { PAD_BUTTON } from "../vehicle/gamepad.ts";
import { DOING } from "../net/body-codec.ts";
import { PREFAB } from "../world/constants.ts";
import { citySeats, SEAT } from "../world/openworld/street-seats.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
/** Seconds the traffic needs to stand its first kerb cars. */
const SETTLE_S = 3;
/** The longest sitting down may take from the press (s): the walk to the seat and the clip. */
const SIT_S = 3;
/** How far (m) out in front of the seat he stands when he presses. */
const FROM_SEAT_M = 0.8;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;

const interact = () => rig.engine["onFoot"].interact;
const act = () => rig.engine["onFoot"].hud()!.act;

/** Fire pressed and let go. */
function fire(): void {
  rig.engine["onFoot"].arms.press();
  rig.engine["onFoot"].arms.release();
}

/** The first of a bench's two seats in the park, as `citySeats` has it. */
function benchSeat(): Float64Array {
  const placed = rig.engine["race"].props;
  const seats = citySeats(placed, []);
  for (let row = 0; row < seats.length; row += SEAT.FLOATS) {
    const prop = seats[row + SEAT.prop]!;
    if (prop >= 0 && placed[prop]!.prefab === PREFAB.bench) return seats.subarray(row, row + SEAT.FLOATS);
  }
  throw new Error("the open world has no bench");
}

/** He stands on foot in front of a park bench, looking at it; the seat before him. */
function standByBench(): Float64Array {
  const seat = benchSeat();
  const yaw = seat[SEAT.yaw]!;
  rig.standAt(seat[SEAT.walkX]! + FROM_SEAT_M * detSin(yaw), seat[SEAT.walkZ]! + FROM_SEAT_M * detCos(yaw), yaw + Math.PI);
  return seat;
}

/** Whether his walker is drawn (a hidden slot's matrix scales it to nothing). */
function walkerDrawn(): boolean {
  const matrix = new THREE.Matrix4();
  rig.engine["ragdolls"].pickMesh.getMatrixAt(WALKER_SLOT, matrix);
  return matrix.elements[0] !== 0;
}

/** His own row of the players' drawing: whether it is shown, what it does and where. */
function drawnFigure(): { shown: boolean; activity: number; x: number; z: number } {
  const own = rig.engine["ownCar"]();
  const { poses } = rig.engine["openWorld"].playerArms!;
  return { shown: poses.shown[own] === 1, activity: poses.activity[own]!, x: poses.x[own]!, z: poses.z[own]! };
}

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(SETTLE_S);
});
beforeEach(() => rig.freshAtWheel());
afterAll(() => rig.dispose());

describe("given him on foot in front of a park bench", () => {
  it("when E is pressed, then within 3 s he is drawn seated on it and his walker is not drawn, and W has him on his feet and walking within a second", () => {
    const seat = standByBench();
    rig.press("KeyE");
    rig.run(SIT_S);
    const seated = drawnFigure();
    expect(seated.shown, "his figure is drawn").toBe(true);
    expect(seated.activity, "what his figure does").toBe(ACTIVITY.sit);
    expect(hypot2(seated.x - seat[SEAT.hipX]!, seated.z - seat[SEAT.hipZ]!), "his hips from the seat (m)").toBeLessThan(0.02);
    expect(walkerDrawn(), "his walker drawn while he sits").toBe(false);
    rig.hold("KeyW", 1);
    expect(drawnFigure().shown, "his figure drawn once he is up").toBe(false);
    expect(walkerDrawn(), "his walker drawn once he is up").toBe(true);
    expect(rig.walker().loco.speed, "his speed a second after W (m/s)").toBeGreaterThan(0.8);
  });

  it("when he runs up to it with W still down as E is pressed, then he sits all the same; W let go and pressed again gets him up", () => {
    standByBench();
    rig.engine["keys"].add("KeyW");
    rig.press("KeyE");
    rig.run(0.4);
    rig.engine["keys"].delete("KeyW");
    rig.run(SIT_S);
    expect(drawnFigure().activity, "seated").toBe(ACTIVITY.sit);
    rig.hold("KeyW", 1);
    expect(interact().busy, "still sitting after W").toBe(false);
  });

  it("when fire is pressed while he sits, then no punch is thrown; on his feet again it is", () => {
    standByBench();
    const punched = vi.spyOn(rig.walker(), "punch");
    rig.press("KeyE");
    rig.run(SIT_S);
    fire();
    expect(punched, "punches while seated").not.toHaveBeenCalled();
    rig.press("KeyE");
    rig.run(1);
    fire();
    expect(punched, "punches once up").toHaveBeenCalledTimes(1);
    punched.mockRestore();
  });

  it("when his feet are followed from standing to seated, then neither slides more than a hand's width", () => {
    standByBench();
    rig.press("KeyE");
    let from: { x: number; z: number } | null = null;
    let slid = 0;
    for (let frame = 0; frame < SIT_S / FRAME; frame++) {
      rig.run(FRAME);
      const figure = interact().figure();
      if (figure === null || figure.activity !== ACTIVITY.sitDown) continue;
      // The clip's feet: ahead of the hips by 0.3 m times the same easing that takes the hips back.
      const eased = Math.max(0, Math.min(1, (figure.clock - 0.2) / 0.8));
      const ahead = 0.3 * eased * eased * (3 - 2 * eased);
      const foot = { x: figure.x + ahead * detSin(figure.yaw), z: figure.z + ahead * detCos(figure.yaw) };
      from ??= foot;
      slid = Math.max(slid, hypot2(foot.x - from.x, foot.z - from.z));
    }
    expect(from, "he sat down").not.toBeNull();
    expect(slid, "the farthest his feet moved (m)").toBeLessThan(0.08);
  });
});

describe("given every seat of the city he may take: benches, stoops, rooms on every floor, roofs, the bus shelter", () => {
  // mutation: sed -i 's/Math.abs(_torso.y - seats\[row + SEAT.top\]!) > SAME_FLOOR/Math.abs(_torso.y - seats[row + SEAT.top]!) > 0.4/' src/game/engine/engine-onfoot-interact.ts
  it("when he stands before each and looks at it, then the prompt is to sit on that one, unless somebody is on it", () => {
    if (rig.phase() !== "onFoot") rig.getOut();
    const openWorld = rig.engine["openWorld"];
    const rows = interact().seatRows();
    expect(rows.length, "the city's seats").toBeGreaterThan(citySeats(rig.engine["race"].props, []).length * 5);
    const him = { x: 0, y: 0, z: 0, facing: 0 };
    const torso = vi.spyOn(rig.engine["ragdolls"], "walkerTorso").mockImplementation((out) => out.set(him.x, him.y, him.z) === out);
    const facing = vi.spyOn(rig.walker(), "facing", "get").mockImplementation(() => him.facing);
    const missed: string[] = [];
    let free = 0;
    for (let row = 0; row < rows.length; row += SEAT.FLOATS) {
      if (openWorld.seatTaken(row / SEAT.FLOATS)) continue;
      free++;
      const [hipX, hipZ, , top] = rows.subarray(row, row + SEAT.FLOATS);
      const onSteps = rows[row + SEAT.floor] === top;
      him.x = rows[row + SEAT.walkX]!;
      him.z = rows[row + SEAT.walkZ]!;
      him.y = (onSteps ? 0 : rows[row + SEAT.floor]!) + TORSO_ABOVE_FEET;
      him.facing = detAtan2(hipX! - him.x, hipZ! - him.z);
      interact()["kind"] = "none";
      interact()["look"]();
      const offered = interact()["index"] * SEAT.FLOATS;
      if (interact()["kind"] !== "seat" || rows[offered] !== hipX || rows[offered + SEAT.hipZ] !== hipZ || rows[offered + SEAT.top] !== top) missed.push(`${interact()["kind"]} at the seat at ${hipX!.toFixed(1)}, ${top!.toFixed(1)}, ${hipZ!.toFixed(1)}`);
    }
    torso.mockRestore();
    facing.mockRestore();
    expect(free, "seats nobody is on").toBeGreaterThan(3000);
    expect(missed.slice(0, 5).join("; "), `${missed.length} seats with no prompt`).toBe("");
  });

  // mutation: sed -i 's/^    if (climb > 0) pose.feetY = /    if (climb > 9) pose.feetY = /' src/game/engine/onfoot-figure.ts
  it("when he sits on a stoop, then he is drawn on its step and not in it, and back on the street once he is up", () => {
    const rows = interact().seatRows();
    let row = 0;
    while (rows[row + SEAT.floor] !== rows[row + SEAT.top] || rig.engine["openWorld"].seatTaken(row / SEAT.FLOATS)) row += SEAT.FLOATS;
    rig.standAt(rows[row + SEAT.walkX]!, rows[row + SEAT.walkZ]!, rows[row + SEAT.yaw]! + Math.PI);
    rig.press("KeyE");
    rig.run(SIT_S);
    expect(interact().figure()?.activity, "sitting out on the steps").toBe(ACTIVITY.sitSteps);
    expect(interact().figure()?.feetY, "drawn from the step's top (m)").toBeCloseTo(rows[row + SEAT.top]!, 3);
    rig.press("KeyE");
    rig.run(1.5);
    expect(interact().busy, "up again").toBe(false);
    expect(rig.walker().state, "on his feet").toBe("stand");
  });
});

describe("given a room whose other players see what he does", () => {
  /** What his record says he does, and at which seat. */
  const said = (): { doing: number; seat: number } => {
    const own = rig.engine["ownCar"]();
    const players = rig.engine["openWorld"].playerArms!;
    return { doing: players["saysDoing"][own]!, seat: players["saysAt"][own]! };
  };

  it("when he goes to sit, sits and gets up, then his record says he claims the seat, sits on it, and then does nothing", () => {
    const seat = standByBench();
    const index = seat.byteOffset / seat.BYTES_PER_ELEMENT / SEAT.FLOATS;
    rig.press("KeyE");
    rig.run(2 * FRAME);
    expect(fieldOff(said(), { doing: DOING.claim, seat: index }), "on his way").toBeUndefined();
    rig.run(SIT_S);
    expect(fieldOff(said(), { doing: DOING.sit, seat: index }), "seated").toBeUndefined();
    rig.press("KeyE");
    rig.run(1);
    expect(said().doing, "on his feet").toBe(DOING.none);
  });

  it("when another player takes the seat he is on his way to, then he stays on his feet, and that seat is not offered", () => {
    const seat = standByBench();
    const index = seat.byteOffset / seat.BYTES_PER_ELEMENT / SEAT.FLOATS;
    rig.press("KeyE");
    rig.run(2 * FRAME);
    expect(interact().busy, "control: on his way").toBe(true);
    const taken = vi.spyOn(rig.engine["openWorld"], "seatTaken").mockImplementation((asked) => asked === index);
    try {
      rig.run(1);
      expect([interact().busy, walkerDrawn()], "still at it; his own body drawn").toEqual([false, true]);
      expect(interact()["kind"] === "seat" && interact().at === index, "offered that seat").toBe(false);
    } finally {
      taken.mockRestore();
    }
  });
});

describe("given him seated on a park bench", () => {
  it("when the bench is knocked from under him, then he is on his feet within a second and a half, his own body drawn, and no seat is offered", () => {
    const bench = standByBench()[SEAT.prop]!;
    rig.press("KeyE");
    rig.run(SIT_S);
    expect(drawnFigure().activity, "control: seated").toBe(ACTIVITY.sit);
    const knocked = rig.engine["race"]["knocked"];
    knocked[bench] = 1;
    try {
      rig.run(1.5);
      expect(interact().busy, "still sitting").toBe(false);
      expect(walkerDrawn(), "his walker drawn").toBe(true);
      expect(rig.walker().state, "his walker").toBe("stand");
      expect(act()?.text, "the prompt").not.toBe("Sit");
    } finally {
      knocked[bench] = 0;
    }
  });

  it("when a car runs over him, then he is a ragdoll, drawn, and no seated figure is left", () => {
    const seat = standByBench();
    rig.press("KeyE");
    rig.run(SIT_S);
    expect(drawnFigure().activity, "seated").toBe(ACTIVITY.sit);
    const yaw = seat[SEAT.yaw]!;
    const at = rig.torso();
    const car = rig.cars()[0]!;
    const from = car.group.position.clone();
    const way = car.group.getWorldDirection(new THREE.Vector3());
    car.spawnFacing(at.x + 5 * detSin(yaw), at.z + 5 * detCos(yaw), yaw + Math.PI, 14);
    car.group.updateMatrixWorld(true);
    try {
      rig.run(0.6);
      expect(rig.walker().state, "his walker's state").not.toBe("stand");
      expect(drawnFigure().shown, "a seated figure left").toBe(false);
      expect(walkerDrawn(), "the ragdoll drawn").toBe(true);
    } finally {
      // Off the bench again, and what it knocked back on its spot: the rows after this one stand him there.
      car.spawnFacing(from.x, from.z, Math.atan2(way.x, way.z), 0);
      rig.engine["race"].resetProps();
      rig.engine["ragdolls"].clearProps();
    }
  });
});

describe("given him at a bench with the hook in hand and a cable out", () => {
  it("when D-pad right is pressed, then he does not sit: it reels; the pad's X sits him all the same", () => {
    standByBench();
    rig.press("Digit0");
    const tethers = rig.engine["world"].tethers;
    const slot = tethers.open(rig.engine["ownCar"]());
    const car = rig.cars()[0]!.group.position;
    tethers.setEnd(slot, 0, 0, 0, 0, 0);
    tethers.setEnd(slot, 1, WORLD, car.x, car.y, car.z + 5);
    tethers.fit(slot, rig.cars());
    rig.run(0.3);
    expect(tethers.count, "control: the cable is out").toBe(1);
    rig.engine["onFoot"].padPress(1 << PAD_BUTTON.right, 0);
    expect(interact().busy, "after D-pad right").toBe(false);
    rig.engine["onFoot"].padPress(1 << PAD_BUTTON.west, 0);
    expect(interact().busy, "after X").toBe(true);
    rig.engine.tether.cut();
    interact().release();
  });
});

describe("given the interact control where it has nothing to do", () => {
  it("when E is pressed at the wheel, then the next person is shown as before and nothing sits", () => {
    const cycled = vi.spyOn(rig.engine["openWorld"], "cycleAuto").mockReturnValue(true);
    rig.press("KeyE");
    expect(cycled, "asked for the next person").toHaveBeenCalledWith(1);
    expect(interact().busy, "an action begun at the wheel").toBe(false);
    cycled.mockRestore();
  });

  it("when his bench has been knocked over, then no seat is offered; while it stands there is one", () => {
    const seat = standByBench();
    expect(act()?.text, "the prompt at a standing bench").toBe("Sit");
    const knocked = rig.engine["race"]["knocked"];
    const bench = seat[SEAT.prop]!;
    knocked[bench] = 1;
    rig.run(0.5);
    expect(act()?.text, "the prompt at a bench knocked over").not.toBe("Sit");
    knocked[bench] = 0;
  });

  it("when he sways between a bench's two seats, then the prompt keeps its seat; it changes once he has walked to the other", () => {
    const seat = benchSeat();
    const other = seat.subarray(0, SEAT.FLOATS).map((value) => value);
    const seats = citySeats(rig.engine["race"].props, []);
    for (let row = 0; row < seats.length; row += SEAT.FLOATS) {
      if (seats[row + SEAT.prop] === seat[SEAT.prop] && seats[row + SEAT.hipX] !== seat[SEAT.hipX]) other.set(seats.subarray(row, row + SEAT.FLOATS));
    }
    /** The seat on offer to him standing `share` of the way from the first seat's spot to the other's, a little out in front. */
    const offeredAt = (share: number): number => {
      const yaw = seat[SEAT.yaw]!;
      const x = seat[SEAT.walkX]! + share * (other[SEAT.walkX]! - seat[SEAT.walkX]!) + 0.2 * detSin(yaw);
      const z = seat[SEAT.walkZ]! + share * (other[SEAT.walkZ]! - seat[SEAT.walkZ]!) + 0.2 * detCos(yaw);
      rig.standAt(x, z, yaw + Math.PI);
      expect(act()?.text, `the prompt ${share} of the way`).toBe("Sit");
      return interact()["index"];
    };
    const first = offeredAt(0);
    expect(offeredAt(0.6), "a sway past the middle").toBe(first);
    expect(offeredAt(0.4), "and back").toBe(first);
    expect(offeredAt(1), "at the other seat").not.toBe(first);
  });

  it("when he stands behind the bench, then no seat is offered through its back", () => {
    const seat = benchSeat();
    const yaw = seat[SEAT.yaw]!;
    rig.standAt(seat[SEAT.hipX]! - 0.7 * detSin(yaw), seat[SEAT.hipZ]! - 0.7 * detCos(yaw), yaw);
    rig.run(0.3);
    expect(act()?.text, "the prompt behind a bench").not.toBe("Sit");
  });
});
