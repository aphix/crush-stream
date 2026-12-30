import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { must } from "../kernel/must.test-util.ts";
import { CivilianArt } from "../present/civilian-art.ts";
import { FRAME_SECONDS, IN_SIGHT } from "../present/civilian-art.test-util.ts";
import { SnowWatch } from "../present/snow-watch.test-util.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { MEDICS } from "./engine-openworld-medics.ts";

/** An art as its owner draws it: the officers' and the medics' is wrapped in the one that turns their heads. */
type Drawn = Pick<CivilianArt, "update">;

const PACE = 1.4;
const METRES = 5;

let rig: OnFootRig;

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.run(3);
});
afterAll(() => {
  MATERIAL_SNOW.value = 0;
  rig.dispose();
});

/** Every table of people the city draws, with the art that draws it and the row the row below walks. */
function tables(): Record<string, { art: Drawn; poses: CrowdPoses; row: number }> {
  const city = rig.engine["openWorld"];
  const { law, medics, crowd, players, art, playersArt } = { law: city["law"], medics: city["medics"], crowd: city["crowd"], players: city["players"], art: city["art"], playersArt: city["playersArt"] };
  must(law && medics && crowd && players && art && playersArt, "the city's people");
  return {
    resident: { art, poses: crowd.poses, row: 0 },
    "suspect, whom the law draws as on a door's spur": { art, poses: crowd.poses, row: 1 },
    officer: { art: law["art"], poses: law["scene"].copPoses, row: 0 },
    "medics' table's man, who walks": { art: medics["art"], poses: medics.poses, row: MEDICS.collector },
    "player's double": { art: playersArt, poses: players.poses, row: 1 },
  };
}

/** Only `row` of `poses` walks 5 m of open street, drawn by `art`; the prints that reach the mark map. */
function printsOver(art: Drawn, poses: CrowdPoses, row: number, onSpur: boolean): number {
  const { marks } = rig.engine["cine"];
  const print = marks.print.bind(marks);
  let prints = 0;
  marks.print = (kind) => {
    prints++;
    print(kind);
  };
  poses.shown.fill(0);
  poses.shown[row] = 1;
  poses.lying[row] = 0;
  poses.onSpur[row] = onSpur ? 1 : 0;
  poses.activity[row] = ACTIVITY.none;
  poses.speed[row] = PACE;
  poses.yaw[row] = 0;
  poses.feetY[row] = 0;
  try {
    for (let z = 0; z < METRES; z += PACE * FRAME_SECONDS) {
      poses.x[row] = 0;
      poses.z[row] = z;
      poses.stride[row] = z * STRIDE_RADIANS_PER_METRE;
      art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    }
  } finally {
    marks.print = print;
  }
  return prints;
}

describe("given the city's own arts and lying snow", () => {
  // mutation: sed -i '/^    this.carSnow.frame(cars, simDt);/d' src/game/engine/engine.ts
  it("when snow lies, then every car that is out carries some; when it has melted, none does", () => {
    const city = rig.engine["openWorld"];
    const advance = city.frame.bind(city);
    let lies = 1;
    // Over the city's own weather, which is dry.
    city.frame = (dt) => {
      advance(dt);
      MATERIAL_SNOW.value = lies;
    };
    try {
      rig.run(2 * FRAME_SECONDS);
      const out = rig.cars().filter((car) => !car.stored);
      expect(out.length, "control: cars that are out").toBeGreaterThan(1);
      expect(Math.min(...out.map((car) => car.standingSnow.value)), "the barest").toBeGreaterThan(0.1);
      lies = 0;
      rig.run(2 * FRAME_SECONDS);
      expect(Math.max(...rig.cars().map((car) => car.standingSnow.value)), "the whitest").toBe(0);
    } finally {
      Reflect.deleteProperty(city, "frame");
    }
  });

  // mutation: sed -i '/^        life.prams.pressInto(this.cine.marks.prams);/d' src/game/engine/engine.ts
  it("when a resident pushes a pram 5 m, then its wheels' lines reach the mark map", () => {
    MATERIAL_SNOW.value = 1;
    const { crowd, life } = { crowd: rig.engine["openWorld"]["crowd"], life: rig.engine["openWorld"]["life"] };
    must(crowd && life, "the crowd and its prams");
    const pram: Drawn = {
      update: (poses, eyeX, eyeZ, _sight, dt) => {
        poses.activity[0] = ACTIVITY.pushPram;
        life.update(poses, null, crowd.state, 0, eyeX, eyeZ, dt ?? FRAME_SECONDS);
      },
    };
    expect(printsOver(pram, crowd.poses, 0, false), "prints").toBeGreaterThan(20);
    crowd.poses.activity[0] = ACTIVITY.none;
  });

  // mutation: sed -i 's/^        art.steps = new CrowdSteps(capacity, this.cine.marks, nearSlots);/        void capacity;/' src/game/engine/engine.ts
  // mutation: sed -i 's/^    if (poses.lying\[row\] === 1) {/    if (poses.onSpur[row] === 1) return;\n    if (poses.lying[row] === 1) {/' src/game/present/snow-steps.ts
  it("when anybody of any table walks 5 m, then she leaves a print a step", () => {
    MATERIAL_SNOW.value = 1;
    for (const [name, { art, poses, row }] of Object.entries(tables())) expect(printsOver(art, poses, row, name.startsWith("suspect")), `prints of the ${name}`).toBeGreaterThanOrEqual(5);
  });

  // mutation: sed -i 's/^    if (speed < SETTLE_UNDER || .*/    if (speed < SETTLE_UNDER \&\& poses.activity[row] === 0) {/' src/game/present/snow-steps.ts
  it("when the real residents are out in the snow in the morning, at noon and in the evening, then nobody on the ground goes a step or stands two seconds without her print, whatever she is about", () => {
    const city = rig.engine["openWorld"];
    const { crowd, art } = { crowd: city["crowd"], art: city["art"] };
    must(crowd && art instanceof CivilianArt, "the crowd and its art");
    // Fresh snow: nobody stands in a print from before.
    MATERIAL_SNOW.value = 0;
    rig.run(2 * FRAME_SECONDS);
    MATERIAL_SNOW.value = 1;
    const watch = new SnowWatch(crowd.poses);
    const { marks } = rig.engine["cine"];
    const { print } = marks;
    const { steps } = art;
    must(steps, "their steps");
    watch.follow(steps, marks);
    const advance = rig.engine["openWorld"].frame.bind(city);
    city.frame = (dt) => {
      advance(dt);
      MATERIAL_SNOW.value = 1;
      watch.look(dt, city["bodies"]?.held ?? null);
    };
    try {
      for (const hour of [8, 12.5, 18]) {
        city.setHour(hour);
        rig.run(20);
      }
    } finally {
      marks.print = print;
      Reflect.deleteProperty(city, "frame");
      Reflect.deleteProperty(steps, "person");
      Reflect.deleteProperty(steps, "posed");
    }
    expect(watch.seconds.size, "control: how many different things they were about").toBeGreaterThan(4);
    expect(watch.prints, "control: prints").toBeGreaterThan(1000);
    expect(watch.report(), "who left none, by what they were about").toBe("");
  });

  /** Each camera that leaves the car, put up; what it returns takes it down again. */
  const CAMERAS: Record<string, () => () => void> = {
    "the free view": () => {
      rig.engine["view"].enterFree();
      return () => void rig.engine["view"].leaveFree();
    },
    "the Auto camera": () => {
      rig.engine["openWorld"].setAuto(true);
      return () => rig.engine["openWorld"].setAuto(false);
    },
    "the crash cinematic": () => {
      Object.defineProperty(rig.engine["cityCine"], "on", { value: true, configurable: true });
      return () => void Reflect.deleteProperty(rig.engine["cityCine"], "on");
    },
    "his own eyes on foot": () => {
      rig.getOut();
      return () => rig.getIn();
    },
  };

  // mutation: sed -i 's/(this.view.flying || this.autoCamOn/(this.autoCamOn/' src/game/engine/engine.ts
  // mutation: sed -i 's/this.view.flying || this.autoCamOn ||/this.view.flying ||/' src/game/engine/engine.ts
  // mutation: sed -i 's/this.autoCamOn || this.cityCine.on ||/this.autoCamOn ||/' src/game/engine/engine.ts
  // mutation: sed -i 's/this.cityCine.on || this.onFoot.active))/this.cityCine.on))/' src/game/engine/engine.ts
  // mutation: sed -i 's/^    const far = _seen.y < 0 ? .*/    const far = SEEN_AHEAD;/' src/game/present/engine-cine.ts
  it("when a camera that leaves the car films a street 200 m from it, then the marks' windows go by the ground it looks at; from the wheel they go by the car", () => {
    const { engine } = rig;
    const car = rig.cars()[engine["seat"].carIndex]!.group.position;
    for (const [name, putUp] of Object.entries(CAMERAS)) {
      const takeDown = putUp();
      const street = new THREE.Vector3(car.x > 0 ? car.x - 200 : car.x + 200, 0, car.z);
      engine["camera"].position.set(street.x - 5, 3, street.z);
      engine["camera"].lookAt(street);
      engine["camera"].updateMatrixWorld(true);
      const at = engine["markFocus"]();
      expect(Math.abs(at.x - street.x), `${name}: metres off along the view`).toBeLessThan(1);
      expect(Math.abs(at.z - street.z), `${name}: metres off across it`).toBeLessThan(1);
      takeDown();
      expect(engine["markFocus"](), `${name} taken down: the car again`).toBe(car);
    }
  });

  // Seen in review, 2026-12-29: a phone's window reaches 26 m past its middle, so a car 40 m off left no tracks in Auto's long shots.
  // mutation: sed -i 's/this.autoCamOn \&\& this.openWorld.autoCar >= 0) return/false) return/' src/game/engine/engine.ts
  it("when the Auto camera films a car 40 m off from 3 m up, then the windows go by that car", () => {
    const { engine } = rig;
    const world = engine["openWorld"];
    const filmed = rig.cars().findIndex((car, index) => index !== engine["seat"].carIndex && !car.stored);
    expect(filmed, "control: another car is out").toBeGreaterThan(0);
    const { x, z } = rig.cars()[filmed]!.group.position;
    world.setAuto(true);
    Object.defineProperty(world, "autoCar", { value: filmed, configurable: true });
    engine["camera"].position.set(x - 40, 3, z);
    engine["camera"].lookAt(x, 0.7, z);
    engine["camera"].updateMatrixWorld(true);
    expect(engine["markFocus"]().distanceTo(rig.cars()[filmed]!.group.position), "metres off the car").toBe(0);
    Reflect.deleteProperty(world, "autoCar");
    world.setAuto(false);
  });

  // Seen in review, 2026-12-29: from 60 m up the windows stayed under the eye, and the cars in the picture left no tracks.
  // mutation: sed -i 's/Math.max(SEEN_AHEAD, SEEN_FROM_ABOVE . over)/SEEN_AHEAD/' src/game/present/engine-cine.ts
  it("when the lens looks down from 40 m up at a street 50 m off, then the windows go by that street", () => {
    const { engine } = rig;
    engine["view"].enterFree();
    const { x, z } = rig.cars()[engine["seat"].carIndex]!.group.position;
    const camera = engine["camera"];
    camera.position.set(x, 40, z);
    camera.lookAt(x > 0 ? x - 50 : x + 50, 0, z);
    camera.updateMatrixWorld(true);
    expect(Math.abs(engine["markFocus"]().x - x), "metres off, level").toBeCloseTo(50, 0);
    engine["view"].leaveFree();
  });

  // mutation: sed -i 's/^const SEEN_AHEAD = 10;/const SEEN_AHEAD = 30;/' src/game/present/engine-cine.ts
  it("when the lens looks level down a street, then the windows go by the ground 10 m ahead, so a phone's still holds the trail 40 m behind him", () => {
    const { engine } = rig;
    engine["view"].enterFree();
    const { x, z } = rig.cars()[engine["seat"].carIndex]!.group.position;
    engine["camera"].position.set(x, 1.7, z);
    engine["camera"].lookAt(x + 50, 1.7, z);
    engine["camera"].updateMatrixWorld(true);
    expect(engine["markFocus"]().x - x, "metres ahead").toBeCloseTo(10, 3);
    engine["view"].leaveFree();
  });

  // mutation: sed -i 's/^      applyMarkMap(mat);/      void mat;/' src/game/present/track-art.ts
  // mutation: sed -i 's/^  applySnowTracks(material);/  void material;/' src/game/present/prefabs.ts
  it("when the ground's materials are read, then all of it that people walk on shows what is pressed into its snow: the terrain (the alleys' asphalt, the lawns), the roads, the sidewalks (guard)", () => {
    const kinds = new Map<string, boolean>();
    const course = rig.engine["race"].courseGroup;
    must(course, "the course");
    course.traverse((object) => {
      const tag = object.userData.race as { kind: string; surface?: string } | undefined;
      if (!(object instanceof THREE.Mesh) || tag?.surface === undefined) return;
      const { material } = object;
      must(material instanceof THREE.Material, "one material a ground mesh");
      const name = `${tag.kind}, ${tag.surface}`;
      kinds.set(name, (kinds.get(name) ?? true) && material.customProgramCacheKey().includes("|marks"));
    });
    expect(kinds.size, "control: ground meshes found").toBeGreaterThan(1);
    expect([...kinds].filter(([, reads]) => !reads).map(([name]) => name), "ground that shows no track").toEqual([]);
    let slabs = 0;
    course.traverse((object) => {
      if (object instanceof THREE.Mesh && object.material instanceof THREE.Material && object.material.customProgramCacheKey().includes("|tracks")) slabs++;
    });
    expect(slabs, "sidewalk slabs that show them").toBeGreaterThan(0);
  });
});
