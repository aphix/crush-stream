import { describe, expect, it } from "vitest";
import { EVENT_KIND } from "../ai/civilians/civilian-constants.ts";
import { createCityState } from "../ai/civilians/society.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { backSubject, GOT_BACK, PlayersTows, RepoWords, type PlayersCars, type StreetView } from "./repo-players.ts";

const CAR = 3;
const LONG_ENOUGH_S = 301;
const state = createCityState(1, buildOpenWorldMap(layOutLots()), 60);

/** A player on foot at (0, 0) who looks along +z, his car 20 m before him; each field changed as a row says. */
class Scene {
  carZ = 20;
  isOnFoot = true;
  held: number = HELD.none;
  isChased = false;
  isWall = false;
  actor = 0;
  given = 0;
  readonly cars = Array.from({ length: 6 }, (_, id) => ({ group: { position: { x: 0, z: id === CAR ? 20 : 500 } } }));
  readonly players: PlayersCars = {
    lastDrivenBy: (actor) => (actor === this.actor ? CAR : -1),
    onFootAt: (_actor, out) => {
      Object.assign(out, { x: 0, z: 0, heading: 0 });
      return this.isOnFoot;
    },
    holds: () => this.held,
    isDriven: () => !this.isOnFoot,
    myCar: () => (this.isOnFoot ? CAR : -1),
    give: () => {
      this.given++;
      return this.held;
    },
  };
  readonly street: StreetView = { isChased: () => this.isChased, isWallBetween: () => this.isWall };
  readonly tows = new PlayersTows(this.players, this.street, () => this.cars);

  constructor(change: Partial<Pick<Scene, "isOnFoot" | "isChased" | "isWall" | "actor">> & { carZ?: number } = {}) {
    Object.assign(this, change);
    this.cars[CAR]!.group.position.z = this.carZ;
  }
}

describe("given a player's badly parked car", () => {
  const cases: { it: string; scene: Scene; upFor?: number; isFit?: boolean; expected: number }[] = [
    { it: "when he stands before it, then Rita may tow it", scene: new Scene(), expected: CAR },
    { it: "when it is a guest's, then the same goes for him", scene: new Scene({ actor: 2 }), expected: CAR },
    { it: "when he sits in it, then not", scene: new Scene({ isOnFoot: false }), expected: -1 },
    { it: "when it stands behind his back, then not", scene: new Scene({ carZ: -20 }), expected: -1 },
    { it: "when it stands 70 m off, then not", scene: new Scene({ carZ: 70 }), expected: -1 },
    { it: "when a wall is between, then not", scene: new Scene({ isWall: true }), expected: -1 },
    { it: "when the police are after him, then not", scene: new Scene({ isChased: true }), expected: -1 },
    { it: "when he has been in the city for a minute, then not", scene: new Scene(), upFor: 60, expected: -1 },
    { it: "when something else speaks against it, then not", scene: new Scene(), isFit: false, expected: -1 },
  ];
  for (const { it: name, scene, upFor = LONG_ENOUGH_S, isFit = true, expected } of cases) {
    it(name, () => {
      scene.tows.honks(upFor);
      expect(scene.tows.pick(10, () => isFit, () => false)).toBe(expected);
    });
  }

  it("when she has towed one, then she honks twice, and tows no other for three days", () => {
    const { tows } = new Scene();
    tows.honks(LONG_ENOUGH_S);
    tows.hooked(10);
    let honks = 0;
    for (let step = 0; step < 600; step++) if (tows.honks(1 / FRAME_HZ)) honks++;
    expect(honks).toBe(2);
    for (const [day, picked] of [[11, -1], [12, -1], [13, CAR]] as const) expect(tows.pick(day, () => true, () => false), `day ${day}`).toBe(picked);
    expect(tows.pick(11, () => true, () => true), "in a space somebody keeps for himself").toBe(CAR);
  });

  it("when he gets into it at her lot, then an ice cream in his hand pays, empty hands or a gun do not, and with nobody there nobody cares", () => {
    const how = (held: number, isThere: boolean): number => {
      const scene = new Scene({ carZ: 5 });
      scene.held = held;
      scene.tows.lookOut(CAR);
      return scene.tows.gotBack(CAR, isThere);
    };
    expect(how(HELD.cone, true), "an ice cream").toBe(GOT_BACK.paid);
    expect(how(HELD.none, true), "empty hands").toBe(GOT_BACK.tookIt);
    expect(how(HELD.pistol, true), "a gun").toBe(GOT_BACK.tookIt);
    expect(how(HELD.cone, false), "nobody there").toBe(GOT_BACK.nobodyThere);
  });
});

describe("given this machine's player and the city's log", () => {
  /** The words once `log` is heard at second 10 with him at (0, z). */
  const wordsAt = (words: RepoWords, scene: Scene, log: number[], z: number, keeper = -1): string | null => {
    words.frame(Float64Array.from(log), 10, state, -1, scene.cars, 0, z, () => keeper);
    return words.take()?.line ?? null;
  };

  it("when his car goes on her hook, then she calls to him; somebody else's is not his to hear of", () => {
    const scene = new Scene();
    expect(wordsAt(new RepoWords(scene.players), scene, [EVENT_KIND.repoCar, CAR, 9], 0)).toContain("till you pay");
    expect(wordsAt(new RepoWords(scene.players), scene, [EVENT_KIND.repoCar, CAR, 9], 0, 0)).toContain("'s spot! It's mine till you pay");
    expect(wordsAt(new RepoWords(scene.players), scene, [EVENT_KIND.repoCar, CAR + 1, 9], 0)).toBeNull();
    expect(wordsAt(new RepoWords(scene.players), scene, [EVENT_KIND.repoCar, CAR, 1], 0), "a late joiner").toBeNull();
  });

  it("when he comes back to where it stood, then he is told who has it, once each time; not while it still stands there", () => {
    const scene = new Scene();
    const words = new RepoWords(scene.players);
    const log = [EVENT_KIND.repoCar, CAR, 9];
    wordsAt(words, scene, log, 0);
    expect(wordsAt(words, scene, log, 60), "away").toBeNull();
    expect(wordsAt(words, scene, log, 20), "it has not left yet").toBeNull();
    scene.cars[CAR]!.group.position.x = -60;
    expect(wordsAt(words, scene, log, 20), "it is gone").toContain("Rita Repo has it");
    expect(wordsAt(words, scene, log, 20), "told already").toBeNull();
    wordsAt(words, scene, log, 60);
    expect(wordsAt(words, scene, log, 20), "back again").toContain("Rita Repo has it");
  });

  it("when he has it back, then she says what she thinks of how, his ice cream is hers, and where it stood nobody speaks of it any more", () => {
    const after = (how: number): { line: string | null; given: number; later: string | null } => {
      const scene = new Scene();
      scene.held = HELD.cone;
      const words = new RepoWords(scene.players);
      wordsAt(words, scene, [EVENT_KIND.repoCar, CAR, 8], 0);
      const line = wordsAt(words, scene, [EVENT_KIND.repoCar, CAR, 8, EVENT_KIND.repoBack, backSubject(CAR, how), 9], 60);
      scene.cars[CAR]!.group.position.x = -60;
      return { line, given: scene.given, later: wordsAt(words, scene, [EVENT_KIND.repoBack, backSubject(CAR, how), 9], 20) };
    };
    expect(after(GOT_BACK.paid)).toEqual({ line: "Ice cream, for me? All right, we're even.", given: 1, later: null });
    expect(after(GOT_BACK.tookIt)).toEqual({ line: "Hey! You owe me for that!", given: 0, later: null });
    expect(after(GOT_BACK.offTheHook)).toEqual({ line: "Hey! That's my tow!", given: 0, later: null });
    for (const how of [GOT_BACK.nobodyThere, GOT_BACK.dropped]) expect(after(how)).toEqual({ line: null, given: 0, later: null });
  });
});
