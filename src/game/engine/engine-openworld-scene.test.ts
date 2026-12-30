import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { homeModes, pickScene, sceneInPlay, scenesFor } from "../../components/scene-picks.ts";
import { CHEST_HEIGHT, CROWD_TIER_SCALE, POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { decodeShare, encodeShare } from "../hud/share-url.ts";
import { HudStore, INITIAL_HUD, type LookAtHud } from "../hud/hud-store.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { autoScaleRungs } from "../present/player-quality.ts";
import { OWN_FIELD_SCENES, SEEDED_SCENES, SOLO_SCENES } from "../scenes/scene-id.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-course.ts";
import { TRACKS } from "../world/tracks/index.ts";
import { parseTrack } from "../world/track-schema.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, pressKey, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

/** The seed a link pins (hex): the crowd of this run. */
const LINK_SEED = 0xbeef;
/** Seconds the car holds the throttle: long enough to leave its spawn, short of any wall. */
const DRIVE_S = 2;
/** The car must have left its spawn by this much (m). */
const MOVED_M = 3;

describe("given the scene picker", () => {
  it("when the dock and the Home sheet list their scenes, then Open World is on both, in a room too", () => {
    expect(scenesFor(false).some((scene) => scene.id === "openworld" && scene.label === "Open World"), "the dock").toBe(true);
    expect(homeModes(false).some((scene) => scene.id === "openworld"), "the Home sheet").toBe(true);
    expect(scenesFor(true).some((scene) => scene.id === "openworld"), "a room keeps it").toBe(true);
  });

  it("when the scene's rules are read, then it has its own field, a seeded crowd and is not single-player", () => {
    expect(OWN_FIELD_SCENES.openworld, "its own field").toBe(true);
    expect(SEEDED_SCENES.openworld, "the crowd's seed rides the link").toBe(true);
    expect(SOLO_SCENES.openworld, "a room may be in it").toBeUndefined();
  });

  it("when the HUD starts, then the open world is not the scene in play", () => {
    expect(INITIAL_HUD.openworld).toBe(false);
    expect(sceneInPlay(INITIAL_HUD)).toBe("fleet");
  });
});

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let engine: CrashEngine;
let hud: HudStore;
const car = () => engine["live"]()[0]!;

beforeAll(async () => {
  stubBrowser();
  globalThis.location.hash = `#scene=openworld&seed=${LINK_SEED.toString(16)}`;
  hud = new HudStore();
  engine = await bootEngine({ hud });
  runSeconds(engine, 0.5);
});
afterAll(() => {
  engine.dispose();
  setGround(null);
});

describe("given the real engine booted on #scene=openworld with a seed", () => {
  it("when the page opens, then it is the free roam on the city's course, not the first menu course, with no session and no hunters", () => {
    expect(OPENWORLD_ID, "control: the city is not the menu's first course").not.toBe(parseTrack(TRACKS[0]).id);
    expect(engine["sceneId"], "the scene").toBe("openworld");
    expect(engine["race"].active, "race mode carries it").toBe(true);
    expect(engine["race"].free, "the lobby's free roam").toBe(true);
    expect(engine["race"].courseId, "the course").toBe(OPENWORLD_ID);
    expect(engine["race"].phase, "no session").toBe(null);
    expect(engine["race"]["police"], "no hunters").toBe(null);
  });

  it("when the page has opened, then the HUD and the scene buttons name the open world", () => {
    expect(hud.get().openworld, "the HUD flag").toBe(true);
    expect(sceneInPlay(hud.get()), "the scene in play").toBe("openworld");
  });

  it("when the throttle is held, then the player's car, car 0 under the driver's seat, leaves its spawn", () => {
    expect(engine["seat"].mode, "the seat drives").toBe("drive");
    expect(engine["seat"].carIndex, "car 0").toBe(0);
    const spawn = car().group.position.clone();
    engine["keys"].add("KeyW");
    runSeconds(engine, DRIVE_S);
    engine["keys"].delete("KeyW");
    expect(car().group.position.distanceTo(spawn), "metres driven").toBeGreaterThan(MOVED_M);
  });

  it("when the share state is read, then it names the scene and the seed, and the link reads back to both", () => {
    const state = engine["shareState"]();
    expect(state.scene, "scene").toBe("openworld");
    expect(state.seed, "seed").toBe(LINK_SEED);
    const link = decodeShare(encodeShare(state));
    expect(link.scene, "scene after the link").toBe("openworld");
    expect(link.seed, "seed after the link").toBe(LINK_SEED);
  });
});

describe("given the open world in play on the real engine", () => {
  it("when the eye rests on something, then the HUD carries the panel's text, and nothing again when it rests on nothing", () => {
    expect(hud.get().lookAt, "nothing is looked at before the crowd exists").toBe(null);
    const seen: LookAtHud = { title: "Rosa Kim, 34", lines: ["cook at Sal's Diner", "left home"] };
    engine["lookAtText"] = () => seen;
    runSeconds(engine, 0.5);
    expect(hud.get().lookAt?.title, "the panel's title").toBe(seen.title);
    expect(firstMismatch(hud.get().lookAt?.lines, seen.lines), "the panel's lines").toBeUndefined();
    engine["lookAtText"] = () => null;
    runSeconds(engine, 0.5);
    expect(hud.get().lookAt, "back to nothing").toBe(null);
  });

  it("when the eye rests on a resident with Minds off, then her panel ends with her thought and no worker is made; with Minds on, another's panel does too and one worker is made", () => {
    let made = 0;
    vi.stubGlobal(
      "Worker",
      class {
        onmessage = null;
        onerror = null;
        constructor() {
          made++;
        }
        postMessage(): void {}
        terminate(): void {}
      },
    );
    const director = engine["openWorld"];
    const ports = director["ports"];
    const eye = ports.eye;
    const crowd = director["crowd"]!;
    const { x, z, feetY, shown } = crowd.poses;
    const people: number[] = [];
    for (let resident = 0; resident < crowd.poses.count && people.length < 2; resident++) {
      if (shown[resident] === 1 && crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person) people.push(resident);
    }
    expect(people.length, "control: two people shown").toBe(2);
    const thoughtOf = (resident: number): string | undefined => {
      ports.eye = (ray) => {
        ray.eyeX = x[resident]! - 1.5;
        ray.eyeY = feetY[resident]! + CHEST_HEIGHT;
        ray.eyeZ = z[resident]!;
        ray.dirX = 1;
        ray.dirY = 0;
        ray.dirZ = 0;
      };
      runSeconds(engine, 0.5);
      expect(director.minds?.shown.index, "the panel is about her").toBe(resident);
      return director.lookAt()?.lines.at(-1);
    };
    try {
      engine.setMinds(false);
      expect(thoughtOf(people[0]!), "off: her panel's last line").toMatch(/^Thinks "/);
      expect(made, "off: workers made").toBe(0);
      engine.setMinds(true);
      expect(thoughtOf(people[1]!), "on: her panel's last line").toMatch(/^Thinks "/);
      expect(made, "on: workers made").toBe(1);
    } finally {
      ports.eye = eye;
      engine.resetSetting("minds");
      runSeconds(engine, 0.1);
      vi.unstubAllGlobals();
    }
  });

  it("when the open world is up with its map, then netplay has the crowd's link to send and hear through, on this run's key (a client hears the host's crowd through it before it has one)", () => {
    expect(engine.net["game"].crowdLink()?.seed, "the link's key: this device's tier above the seed").toBe(POPULATION_TIER.desktop * CROWD_TIER_SCALE + LINK_SEED);
  });

  it("when it is booted as a desktop, then it runs the desktop's city: 150 people or more, 5 patrol cruisers and 6 bodies, not the phone's", () => {
    const world = engine["openWorld"];
    const { ints, capacity } = world["crowd"]!.state;
    let people = 0;
    for (let resident = 0; resident < capacity; resident++) if (ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person && ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] !== 0) people++;
    expect(people, "people in the city").toBeGreaterThanOrEqual(150);
    expect(world["traffic"]!.patrolPool, "patrol cruisers").toBe(5);
    expect(world["bodies"]!["size"], "bodies").toBe(6);
  });

  // mutation: sed -i '/^        hurdles: () => this.race.courseHurdles(),$/d' src/game/engine/engine.ts
  it("when the open world is up, then its law has the city's fences and benches for a foot chase to go over", () => {
    expect(engine["openWorld"]["law"]!["scene"].foot.walkers.hurdles?.["solids"].length ?? 0, "things on the course").toBeGreaterThan(500);
  });

  it("when the open world runs, then the HUD carries its clock as a whole game minute of the day, and no other scene has one", () => {
    runSeconds(engine, 1);
    const minute = hud.get().gameMinute;
    expect(Number.isInteger(minute) && minute! >= 0 && minute! < 1440, `a whole minute of the day: ${minute}`).toBe(true);
    expect(minute! % 5, "read in steps of five").toBe(0);
    expect(minute, "the director's clock").toBe(engine["openWorld"].gameMinute());
    try {
      pickScene({ current: engine }, sceneInPlay(hud.get()), "fleet");
      runSeconds(engine, 0.1);
      expect(hud.get().gameMinute, "no clock in the fleet").toBe(null);
    } finally {
      engine["setScene"]("openworld");
      runSeconds(engine, 0.1);
    }
  });

  it("when the hour is set to 13 and then to 21, then the HUD's clock reads that hour", () => {
    const clockAt = (hour: number): number | null => {
      engine["openWorld"].setHour(hour);
      runSeconds(engine, 1);
      return hud.get().gameMinute;
    };
    const day = clockAt(13);
    expect(day! >= 780 && day! <= 800, `at hour 13 the clock reads 13:00 to 13:20 (minute ${day})`).toBe(true);
    expect(day! % 5, "read in steps of five").toBe(0);
    const night = clockAt(21);
    expect(night! >= 1260 && night! <= 1280, `at hour 21 the clock reads 21:00 to 21:20 (minute ${night})`).toBe(true);
    expect(night! % 5, "read in steps of five").toBe(0);
  });

  it("when the Fleet button is pressed, then race mode and the lobby are left, the HUD flag drops and the sandbox's field is back", () => {
    pickScene({ current: engine }, sceneInPlay(hud.get()), "fleet");
    expect(engine["sceneId"], "the scene").toBe("fleet");
    expect(engine["race"].active, "race mode").toBe(false);
    expect(engine["race"].free, "the lobby").toBe(false);
    expect(hud.get().openworld, "the HUD flag").toBe(false);
    expect(engine["carCount"], "the sandbox's cars").toBe(engine["sandboxCars"]);
    expect(engine.net["game"].crowdLink(), "no crowd link outside the open world").toBe(null);
  });

  it("when a room takes the lobby over from the solo scene, then the scene is the room's, still on the city, and the HUD still flags the open world", () => {
    engine["setScene"]("openworld");
    expect(engine["sceneId"], "control: the solo scene").toBe("openworld");
    engine.net["game"].enterRace(false, true);
    expect(engine["sceneId"], "the room's scene").toBe("race");
    expect(engine["race"].courseId, "still the city").toBe(OPENWORLD_ID);
    runSeconds(engine, 0.3);
    expect(hud.get().openworld, "the flag follows the course").toBe(true);
  });

  it("when he joins a room with a cable out, then the cable goes, and one he ties there stays through the host's race messages (each cleared the hook, and a shot fired just before one was lost)", () => {
    engine["setScene"]("openworld");
    const { tethers } = engine["world"];
    tethers.open(0);
    engine.net.role = "client";
    try {
      engine.net["game"].enterRace(false, true);
      expect(tethers.count, "cables after joining").toBe(0);
      tethers.open(0);
      engine.net["game"].enterRace(false, true);
      expect(tethers.count, "cables after the next message").toBe(1);
    } finally {
      engine.net.role = "off";
      tethers.clear();
    }
  });
});

/** Somewhere within 40 m of (x, z) with sidewalk a meter to every side. */
function onSidewalk(x: number, z: number): { x: number; z: number } {
  const floor = engine["drawnFloor"];
  must(floor !== null, "the city's drawn street");
  const height = (px: number, pz: number): number => {
    const up = new Float32Array(1);
    floor.raise([px], [pz], 0, up, 0);
    return up[0]!;
  };
  for (let out = 2; out < 40; out++) {
    for (const [sx, sz] of [[out, 0], [-out, 0], [0, out], [0, -out]] as const) {
      if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([ax, az]) => height(x + sx + ax!, z + sz + az!) > 0.055)) return { x: x + sx, z: z + sz };
    }
  }
  throw new Error("no sidewalk near");
}

describe("given a door torn off the player's car, lying on a sidewalk of the city", () => {
  // mutation: sed -i 's/^      this.partsOnCurb.lend(this.live(), this.showOpenWorld ? this.drawnFloor : null);//' src/game/engine/engine.ts
  // mutation: sed -i 's/^      this.partsOnCurb.takeBack();//' src/game/engine/engine.ts
  it("when a frame is drawn, then the picture has it 6 cm up, on the slab, and before and after it the sim has it on its flat ground", () => {
    const own = car();
    const slot = own["parts"].findIndex((part) => part.name === "doorL");
    own["detachPart"](own["parts"][slot]!, 0);
    const { object, velocity } = own["parts"][slot]!;
    const { x, z } = onSidewalk(own.group.position.x, own.group.position.z);
    // Let fall there, it comes to rest by itself.
    object.position.set(x, 1, z);
    velocity.set(0, 0, 0);
    runSeconds(engine, 4);
    expect(object.position.y, "control: it is down").toBeLessThan(0.9);
    const drawn: number[] = [];
    const sims: number[] = [];
    const render = vi.spyOn(engine["cine"], "render").mockImplementation((scene) => {
      // As the renderer does before it draws.
      scene.updateMatrixWorld();
      drawn.push(object.matrixWorld.elements[13]!);
    });
    const updateCamera = engine["updateCamera"].bind(engine);
    engine["updateCamera"] = (dt) => {
      sims.push(object.position.y);
      updateCamera(dt);
    };
    // The first to run once the picture is done; the blend between two steps would hide a part left up.
    const given: number[] = [];
    const frameDrawn = engine["frameDrawn"].bind(engine);
    engine["frameDrawn"] = () => {
      given.push(object.position.y);
      frameDrawn();
    };
    runSeconds(engine, 0.1);
    engine["frameDrawn"] = frameDrawn;
    render.mockRestore();
    engine["updateCamera"] = updateCamera;
    expect(drawn.length, "frames drawn").toBeGreaterThan(0);
    expect(drawn.at(-1)! - object.position.y, "the picture over the sim (m)").toBeCloseTo(0.06, 3);
    expect(sims.at(-1), "the camera's solids see the sim's").toBe(object.position.y);
    expect(given.at(-1), "given back as soon as the picture is done").toBe(sims.at(-1));
  });
});

describe("given the player's car standing in the city, on the road and then on a sidewalk", () => {
  /** What a frame has of the car once it stands: its height over the sim's own in the lamps' light, in the picture and after it, and the driver's eye's (m). */
  function heightsAt(x: number, z: number): { lamps: number; picture: number; after: number; eye: number } {
    const own = car();
    const { group } = own;
    own.spawnFacing(x, z, own.yaw, 0);
    runSeconds(engine, 1.5);
    let [sim, lamps, picture, after, eye] = [0, 0, 0, 0, 0];
    const cine = vi.spyOn(engine["cine"], "render").mockImplementation((scene, camera) => {
      scene.updateMatrixWorld();
      picture = group.matrixWorld.elements[13]!;
      eye = camera.position.y;
    });
    const lit = vi.spyOn(engine["lampLights"], "update").mockImplementation(() => void (lamps = group.position.y));
    const updateCamera = engine["updateCamera"].bind(engine);
    const frameDrawn = engine["frameDrawn"].bind(engine);
    engine["updateCamera"] = (dt) => {
      sim = group.position.y;
      updateCamera(dt);
    };
    engine["frameDrawn"] = () => {
      after = group.position.y;
      frameDrawn();
    };
    runSeconds(engine, 0.05);
    engine["updateCamera"] = updateCamera;
    engine["frameDrawn"] = frameDrawn;
    cine.mockRestore();
    lit.mockRestore();
    return { lamps: lamps - sim, picture: picture - sim, after: after - sim, eye: eye - sim };
  }

  it("when he drives in first person, then the picture, the lamps' light and his eye have the car up on the street as drawn alike, and the sim has it back as soon as the picture is done", () => {
    const { x, z } = car().group.position;
    const seat = engine["seat"];
    const was = seat.view;
    seat.view = "first";
    try {
      const road = heightsAt(x, z);
      const spot = onSidewalk(x, z);
      const sidewalk = heightsAt(spot.x, spot.z);
      for (const [name, at, top] of [["road", road, 0.015], ["sidewalk", sidewalk, 0.06]] as const) {
        expect(at.picture, `${name}: the picture`).toBeCloseTo(top, 3);
        expect(at.lamps, `${name}: the lamps' light`).toBeCloseTo(at.picture, 6);
        expect(at.after, `${name}: the sim's again`).toBe(0);
      }
      expect(sidewalk.eye - road.eye, "his eye, the more on the sidewalk").toBeCloseTo(sidewalk.picture - road.picture, 2);
    } finally {
      seat.view = was;
    }
  });
});

describe("given a car of the city tied behind the player's, both standing", () => {
  // mutation: in engine-race.ts `follow`, `const rolls = 1;`
  it("when the cable has pulled and leads off to the side of its nose, then it stands still: its front wheels are held toward the cable, and it turned on the spot until something hit it", () => {
    engine["setScene"]("openworld");
    runSeconds(engine, 3);
    const { tethers } = engine["world"];
    const cars = engine["live"]();
    const kerb = engine["openWorld"]["traffic"]!["kerb"];
    const rear = cars.findIndex((other, id) => id > 0 && kerb.holds(id) && !other.stored);
    expect(rear, "control: a parked car of the city is near").toBeGreaterThan(0);
    const { x, z } = car().group.position;
    const yaw = car().yaw;
    // Eight metres behind the player's car, its nose 60 degrees off the line to it.
    cars[rear]!.spawnFacing(x - Math.sin(yaw) * 8, z - Math.cos(yaw) * 8, yaw + Math.PI / 3, 0);
    runSeconds(engine, 1);
    const slot = tethers.open(0);
    for (const [end, id] of [0, rear].entries()) {
      const centre = cars[id]!.frame.centre;
      tethers.setEnd(slot, end, id, centre.x, centre.y, centre.z);
    }
    try {
      tethers.fit(slot, cars);
      tethers.pulled(slot, 5000);
      expect(tethers.pullsCar(rear), "control: it is towed").toBe(true);
      const before = cars[rear]!.yaw;
      runSeconds(engine, 3);
      expect(Math.abs(cars[rear]!.yaw - before), "radians it turned in 3 s").toBeLessThan(0.02);
    } finally {
      tethers.clear();
    }
  });
});

describe("given the number pad's plus and minus in the open world", () => {
  /** The hour the stage lights the open world by, and the crowd's own clock. */
  const lightHour = (): number => engine["stage"]["dayHour"]!;
  const crowdSeconds = (): number => engine["openWorld"].crowdTime();
  const HOURS_PER_DAY = 24;
  /** A game hour is sixty game minutes, a crowd second each. */
  const SECONDS_PER_HOUR = 60;
  const EPSILON = 1e-9;
  /** The owner's keys, as the browser names them: the number pad's plus and minus, and H. */
  const NUMPAD_PLUS = "NumpadAdd";
  const NUMPAD_MINUS = "NumpadSubtract";
  const KEY_H = "KeyH";

  it("when plus is pressed in solo, then the stage's light and the crowd's clock stand on the next whole game hour at once; minus is the hour before, a day on; and H still opens the race view and leaves the hour alone", () => {
    runSeconds(engine, 1.5);
    const before = lightHour();
    const seconds = crowdSeconds();
    expect(before, "the light follows the crowd's hour").not.toBeNull();
    pressKey(engine, NUMPAD_PLUS);
    const forward = lightHour();
    expect(((forward - (Math.floor(before) + 1)) % HOURS_PER_DAY + HOURS_PER_DAY) % HOURS_PER_DAY, "the next whole hour").toBeLessThan(EPSILON);
    const skipped = crowdSeconds() - seconds;
    expect(skipped, "the crowd's clock is on, to the hour's start").toBeGreaterThan(0);
    expect(skipped, "by under an hour (a crowd second is a game minute)").toBeLessThanOrEqual(SECONDS_PER_HOUR);
    pressKey(engine, NUMPAD_MINUS);
    const back = lightHour();
    expect(((forward - 1 - back) % HOURS_PER_DAY + HOURS_PER_DAY) % HOURS_PER_DAY, "an hour back from a whole hour").toBeLessThan(EPSILON);
    expect(crowdSeconds() - seconds, "the hour before is a day's other hours on").toBe(skipped + (HOURS_PER_DAY - 1) * SECONDS_PER_HOUR);
    const full = engine["race"].fullUi;
    pressKey(engine, KEY_H);
    expect(engine["race"].fullUi, "H toggles the race view").toBe(!full);
    expect(lightHour(), "H leaves the hour alone").toBe(back);
    pressKey(engine, KEY_H);
    expect(engine["race"].fullUi, "H again").toBe(full);
  });

  it("when the engine is in a room, then plus and minus move neither the light nor the crowd's clock", () => {
    const light = lightHour();
    const seconds = crowdSeconds();
    engine.net.role = "host";
    try {
      pressKey(engine, NUMPAD_PLUS);
      pressKey(engine, NUMPAD_MINUS);
    } finally {
      engine.net.role = "off";
    }
    expect(lightHour(), "the light").toBe(light);
    expect(crowdSeconds(), "the crowd's clock").toBe(seconds);
  });
});

describe("given the open world up on Auto, with no match running", () => {
  it("when a frame reaches the render-scale and detail governors, then both are told a match is running, so a phone's pixel ratio can step down", () => {
    expect(engine["showOpenWorld"], "control: the city is up").toBe(true);
    expect(engine["autoFx"].auto, "control: Auto is on").toBe(true);
    const told: boolean[] = [];
    const scale = vi.spyOn(engine["quality"], "govern").mockImplementation((_a, _b, _c, _d, matching) => (told.push(matching), false));
    const detail = vi.spyOn(engine["detailGov"], "frame").mockImplementation((_a, _b, _c, _d, _e, matching) => (told.push(matching), null));
    engine["fxFrame"](0.025, 0);
    scale.mockRestore();
    detail.mockRestore();
    expect(told.join(","), "detail then scale").toBe("true,true");
  });
});

/** Auto's scales as a phone's screen (pixel ratio 2.6) gives them on WebGL, started over at the top: this stub's screen is 1, where WebGL's Auto has no scale under it to step to. */
function autoOnPhoneScreen(): void {
  Object.assign(engine["quality"], { autoRungs: autoScaleRungs(2.6, false) });
  engine["quality"].restartAuto();
}

describe("given the open world with Scale on Auto", () => {
  it("when GPU-bound frames run for 40 s under a tier picked by hand and then under Auto's, then WebGL's render scale stays under the first and is lowered under the second", async () => {
    await engine.setFxTier("high");
    engine.setRenderScale("auto");
    autoOnPhoneScreen();
    expect(engine["showOpenWorld"], "control: the city is up").toBe(true);
    const top = engine["quality"].pixelRatio;
    // A frame costs 28 ms of GPU at a scale of 1, the fill going with its square: lowering the scale buys frames.
    const gpu = vi.spyOn(engine["cine"], "gpuMs").mockImplementation(() => 28 * engine["quality"].pixelRatio ** 2);
    engine["workMs"] = 4;
    engine["renderMs"] = 4;
    const run = (): void => {
      for (let ms = 0; ms < 40_000; ) {
        const wall = Math.max(1000 / 60, engine["cine"].gpuMs());
        ms += wall;
        engine["fxFrame"](wall / 1000, 0);
      }
    };
    try {
      run();
      expect(engine["autoFx"].auto, "control: the tier is the player's pick").toBe(false);
      expect(engine["quality"].pixelRatio, "under a picked tier").toBe(top);
      engine.setFxAuto();
      run();
      expect(engine["quality"].pixelRatio, "under Auto's").toBeLessThan(top);
    } finally {
      gpu.mockRestore();
      engine.setFxAuto();
    }
  });

  it("when a bench step holds the adaptive settings, then 40 s of the same GPU-bound frames move neither the render scale nor the FX tier", async () => {
    engine.setFxAuto();
    engine.setRenderScale("auto");
    autoOnPhoneScreen();
    expect(engine["autoFx"].auto, "control: the tier is on Auto").toBe(true);
    const top = engine["quality"].pixelRatio;
    const tier = engine["cine"].tier;
    const gpu = vi.spyOn(engine["cine"], "gpuMs").mockImplementation(() => 28 * engine["quality"].pixelRatio ** 2);
    engine["workMs"] = 4;
    engine["renderMs"] = 4;
    engine.holdAdaptive(true);
    try {
      for (let ms = 0; ms < 40_000; ) {
        const wall = Math.max(1000 / 60, engine["cine"].gpuMs());
        ms += wall;
        engine["fxFrame"](wall / 1000, 0);
      }
      expect(engine["quality"].pixelRatio, "the render scale").toBe(top);
      expect(engine["cine"].tier, "the FX tier").toBe(tier);
    } finally {
      engine.holdAdaptive(false);
      gpu.mockRestore();
      engine.setFxAuto();
    }
  });
});

describe("given a wreck at the curb that the city has cleared away", () => {
  /** Frames that end between two steps of the sim, as a player's nearly always do. */
  const SCREEN_HZ = 144;

  it("when it has gone, then nobody who is told only where the cars are, a guest or a clip, sees a whole car where the wreck was", () => {
    if (!hud.get().openworld) engine["setScene"]("openworld");
    runSeconds(engine, 3);
    const cars = engine["live"]();
    const kerb = engine["openWorld"]["traffic"]!["kerb"];
    const id = cars.findIndex((other, at) => at > 0 && kerb.holds(at) && !other.stored);
    expect(id, "control: a parked car of the city is near").toBeGreaterThan(0);
    const wreck = cars[id]!;
    wreck.disable();
    engine["storeTrafficCar"](wreck, id);
    expect([wreck.stored, wreck.group.visible], "control: it is going").toEqual([false, true]);
    let between = 0;
    for (let frame = 0; frame < SCREEN_HZ && !wreck.stored; frame++) {
      engine.advance(1 / SCREEN_HZ, { frameDt: 1 / SCREEN_HZ });
      between = engine.pace.alpha;
    }
    expect([wreck.stored, wreck.group.visible, wreck.crashed], "control: gone, and whole again").toEqual([true, false, false]);
    expect(between, "control: that frame ended between two steps").toBeLessThan(1);
    const { x, z } = wreck.group.position;
    expect(engine["race"].stored(id, x, z), `put away, it stands at (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(true);
  });
});
