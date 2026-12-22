import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { VOICES } from "../present/audio-mix.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { cageLift } from "../vehicle/car-cage-rig.ts";
import { bumperMaterialId } from "../vehicle/car-materials.ts";
import { CAR_STYLES, CAR_STYLE_IDS } from "../vehicle/car-variants.ts";
import { paint } from "../vehicle/test-support.ts";
import { assignClass, STYLE_CLASS } from "../vehicle/vehicle-classes.ts";
import type { HitEvent, SoundMat } from "../present/hit-sound.ts";
import { AudioFeed, type FeedCar, type HitSink, type PairContact } from "./engine-audio-feed.ts";

const FRAME = 1 / FRAME_HZ;

type Scrape = { id: number; speed: number; force: number; a: SoundMat; b: SoundMat };

/** A sink that keeps what it hears (the feed reuses its event, so each is copied). */
function recorder(): HitSink & { hits: HitEvent[]; scrapes: Scrape[] } {
  const hits: HitEvent[] = [];
  const scrapes: Scrape[] = [];
  return {
    hits,
    scrapes,
    hit: (e) => void hits.push({ ...e }),
    scrape: (e) => void scrapes.push({ id: e.id, speed: e.speed, force: e.force, a: e.a, b: e.b }),
  };
}

/** A car the feed reads: `bits` are its panes' states, `part` what the sim finds at a contact on it (a panel's paint unless a test says a bumper, a tyre or the floor pan), and `lift` the class lift its rest frame takes off (`restPointOf`; a monster's is 0.87 m). */
function makeCar(): FeedCar & { bits: number; part: MaterialId; lift: number } {
  const car = {
    velocity: new THREE.Vector3(),
    stored: false,
    airborne: false,
    wheelsDown: 15,
    group: { position: new THREE.Vector3(), visible: true, matrixWorld: new THREE.Matrix4() },
    style: { dims: { rideHeight: 0.18 } },
    part: MAT.CAR_PAINT as MaterialId,
    lift: 0,
    restPointOf: (world: THREE.Vector3, out: THREE.Vector3) => out.set(world.x - car.group.position.x, world.y - car.group.position.y - car.lift, world.z - car.group.position.z),
    surfaceAt: () => car.part,
    glassPanes: [{ name: "windshield" as const }, { name: "rear" as const }],
    bits: 0,
    bodySlides: 0,
    glassBits: () => car.bits,
    glassWorld: (_name: string, out: THREE.Vector3) => out.set(3, 1, 4),
  };
  return car;
}

function pairHit(impulse: number, y = 0.5): PairContact {
  return { impulse, contact: { x: 1, y, z: 2 }, normal: { x: 1, y: 0, z: 0 } };
}

function setup() {
  const sink = recorder();
  const cars = [makeCar(), makeCar(), makeCar()];
  const feed = new AudioFeed(sink, () => cars);
  const frame = (focus: FeedCar | null = null, rate = 1): void => feed.frame(FRAME, rate, focus, 0, 0, 0);
  frame();
  return { sink, cars, feed, frame };
}

describe("given two cars that meet", () => {
  it("when they hit hard on their panels, then one hit is heard at the contact with both fibreglass and the impulse the sim gave", () => {
    const { sink, cars, feed, frame } = setup();
    feed.pair(cars[0]!, cars[1]!, pairHit(14));
    frame();
    expect(sink.hits.length).toBe(1);
    expect([sink.hits[0]!.a, sink.hits[0]!.b], "materials").toEqual(["fibreglass", "fibreglass"]);
    expect([sink.hits[0]!.impulse, sink.hits[0]!.x, sink.hits[0]!.y, sink.hits[0]!.z], "impulse and place").toEqual([14, 1, 0.5, 2]);
  });

  it("when the same contact reports itself on each of six slices, then it is one hit; a touch under 1.5 m/s is none", () => {
    const { sink, cars, feed, frame } = setup();
    for (let s = 0; s < 6; s++) feed.pair(cars[0]!, cars[1]!, pairHit(14 - s));
    feed.pair(cars[0]!, cars[2]!, pairHit(1));
    frame();
    expect(sink.hits.length).toBe(1);
  });

  it("when a pane of one of them breaks in the same frame, then the hit sounds as glass against fibreglass", () => {
    const { sink, cars, feed, frame } = setup();
    feed.pair(cars[0]!, cars[1]!, pairHit(20));
    cars[1]!.bits = 2;
    frame();
    const hit = sink.hits.find((h) => h.impulse === 20)!;
    expect([hit.a, hit.b]).toEqual(["glass", "fibreglass"]);
  });
});

describe("given a contact that is held", () => {
  it("when two cars stay pressed for a second, reporting every frame, then it is one hit, not one every tenth of a second", () => {
    const { sink, cars, feed, frame } = setup();
    for (let f = 0; f < FRAME_HZ; f++) {
      feed.pair(cars[0]!, cars[1]!, pairHit(14));
      frame();
    }
    expect(sink.hits.length).toBe(1);
  });

  it("when the sim crawls at a fiftieth of real time and reports the contact every fiftieth frame, then it is still one hit", () => {
    const { sink, cars, feed, frame } = setup();
    for (let f = 0; f < 4 * FRAME_HZ; f++) {
      if (f % 50 === 0) feed.pair(cars[0]!, cars[1]!, pairHit(14));
      frame(null, 0.02);
    }
    expect(sink.hits.length).toBe(1);
  });

  it("when it parts for 0.2 s and meets again, then the second meeting is a second hit", () => {
    const { sink, cars, feed, frame } = setup();
    feed.pair(cars[0]!, cars[1]!, pairHit(14));
    frame();
    for (let f = 0; f < 12; f++) frame();
    feed.pair(cars[0]!, cars[1]!, pairHit(14));
    frame();
    expect(sink.hits.length).toBe(2);
  });

  it("when a held contact's impulse grows past half as much again after a tenth of a second, then that blow is a second hit; a smaller rise is not", () => {
    const { sink, cars, feed, frame } = setup();
    for (const impulse of [14, 18, 20]) {
      feed.pair(cars[0]!, cars[1]!, pairHit(impulse));
      frame();
    }
    for (let f = 0; f < 8; f++) {
      feed.pair(cars[0]!, cars[1]!, pairHit(20));
      frame();
    }
    expect(sink.hits.length, "14, 18, 20: one hit").toBe(1);
    feed.pair(cars[0]!, cars[1]!, pairHit(25));
    frame();
    expect(sink.hits.length, "25 is past 1.5 x 14").toBe(2);
  });

  it("when a car grinds a wall after a 20 m/s hit, reporting every frame at 3 m/s for a second, then a 12 m/s bale it meets is a second hit", () => {
    const { sink, cars, feed, frame } = setup();
    feed.wall(cars[0]!, 20, 0, 0, 0, "concrete");
    frame();
    for (let f = 0; f < FRAME_HZ; f++) {
      feed.wall(cars[0]!, 3, 0, 0, 0, "concrete");
      frame();
    }
    feed.wall(cars[0]!, 12, 2, 0, 0, "hay");
    frame();
    expect(sink.hits.map((h) => h.b)).toEqual(["concrete", "hay"]);
  });

  it("when a car grazes at 0.5 m/s for a second and then a 9 m/s hit lands on the same car, then that is a hit", () => {
    const { sink, cars, feed, frame } = setup();
    for (let f = 0; f < FRAME_HZ; f++) {
      feed.wall(cars[0]!, 0.5, 0, 0, 0, "concrete");
      frame();
    }
    expect(sink.hits.length, "a graze is no hit").toBe(0);
    feed.wall(cars[0]!, 9, 0, 0, 0, "concrete");
    frame();
    expect(sink.hits.length).toBe(1);
  });
});

describe("given the sim standing still (paused, held or waiting: rate 0)", () => {
  it("when a contact is reported, two seconds of frames pass at rate 0, and it is reported again, then it is one hit, not two", () => {
    const { sink, cars, feed, frame } = setup();
    feed.pair(cars[0]!, cars[1]!, pairHit(14));
    frame(null, 0);
    for (let f = 0; f < 2 * FRAME_HZ; f++) frame(null, 0);
    feed.pair(cars[0]!, cars[1]!, pairHit(14));
    frame(null, 0);
    expect(sink.hits.length).toBe(1);
  });

  it("when a car is in the air for two seconds at rate 0, then landing builds no air time: its landing is not heard", () => {
    const h = setup();
    const car = h.cars[0]!;
    car.airborne = true;
    car.wheelsDown = 0;
    car.velocity.y = -8;
    for (let f = 0; f < 2 * FRAME_HZ; f++) h.frame(null, 0);
    car.airborne = false;
    car.wheelsDown = 15;
    car.velocity.y = 0;
    h.frame(null, 0);
    expect(h.sink.hits.length).toBe(0);
  });
});

describe("given the queue before the frame plays it", () => {
  it("when thirty faint near hits fill it and a hard hit 300 m off arrives, then the far hit is not in the queue, which holds only near ones", () => {
    const { feed } = setup();
    for (let k = 0; k < 30; k++) feed.wall(makeCar(), 5, 1, 0, 0, "concrete");
    feed.wall(makeCar(), 90, 300, 0, 0, "concrete");
    const queued = Array.from(feed["qImpulse"].subarray(0, feed["queued"]));
    expect(queued.length, "the queue is full").toBeGreaterThan(0);
    expect(queued.includes(90), "the far hit was queued").toBe(false);
    expect(queued.every((impulse) => impulse === 5), "only the near hits").toBe(true);
  });

  it("when a hit lands past 400 m with the queue empty, then nothing is queued", () => {
    const { feed } = setup();
    feed.wall(makeCar(), 90, 500, 0, 0, "concrete");
    expect(feed["queued"]).toBe(0);
  });
});

describe("given a car that meets a wall or prop", () => {
  it("when a hay bale is hit on a panel, then the pair is fibreglass and the material the course gave", () => {
    const { sink, cars, feed, frame } = setup();
    feed.wall(cars[0]!, 9, 5, 0.4, 6, "hay");
    frame();
    expect([sink.hits[0]!.a, sink.hits[0]!.b]).toEqual(["fibreglass", "hay"]);
    expect([sink.hits[0]!.x, sink.hits[0]!.z]).toEqual([5, 6]);
  });
});

/** Car `car` flies for half a second falling at 8 m/s, then is on its four wheels: the frame it lands is the last one run. */
function flyAndLand(frame: (focus: FeedCar | null) => void, car: FeedCar, focus: FeedCar | null = null): void {
  car.airborne = true;
  car.wheelsDown = 0;
  car.velocity.y = -8;
  for (let f = 0; f < 30; f++) frame(focus);
  car.airborne = false;
  car.wheelsDown = 15;
  car.velocity.y = 0;
  frame(focus);
}

describe("given a car that lands", () => {
  it("when it comes down on its four wheels after half a second in the air at 8 m/s, then rubber meets the surface under it at the fall's speed", () => {
    const h = setup();
    flyAndLand(h.frame, h.cars[0]!);
    expect(h.sink.hits.length).toBe(1);
    expect(h.sink.hits[0]!.a).toBe("rubber");
    expect(h.sink.hits[0]!.impulse).toBe(8);
  });

  it("when the car is the focus car, then its landing is the tyres' thud and the feed hears none", () => {
    const h = setup();
    flyAndLand(h.frame, h.cars[0]!, h.cars[0]!);
    expect(h.sink.hits.length).toBe(0);
  });

  it("when it is placed 50 m away in mid-flight and lands there, then no landing is heard", () => {
    const h = setup();
    const car = h.cars[0]!;
    car.airborne = true;
    car.velocity.y = -8;
    for (let f = 0; f < 30; f++) h.frame();
    car.group.position.x = 50;
    car.airborne = false;
    car.velocity.y = 0;
    h.frame();
    h.frame();
    expect(h.sink.hits.length).toBe(0);
  });

  it("when upward speed jumps with a wheel off the ground, then it is the body that slams: steel; on four wheels with no flight, nothing", () => {
    const h = setup();
    h.cars[0]!.wheelsDown = 3;
    h.cars[0]!.velocity.y = -8;
    h.frame();
    h.cars[0]!.velocity.y = 0;
    h.frame();
    expect(h.sink.hits[0]!.a).toBe("steel");
    h.cars[1]!.velocity.y = -8;
    h.frame();
    h.cars[1]!.velocity.y = 0;
    h.frame();
    expect(h.sink.hits.length, "the wheels-down jump added none").toBe(1);
  });
});

describe("given a contact on one part of a car", () => {
  /** A pair contact `riseM` m over the ground that lands on `part` of the first car. */
  const struck = (part: MaterialId, riseM = 0.6): SoundMat[] => {
    const { sink, cars, feed, frame } = setup();
    cars[0]!.part = part;
    feed.pair(cars[0]!, cars[1]!, pairHit(14, riseM));
    frame();
    return [sink.hits[0]!.a, sink.hits[0]!.b];
  };

  it("when it is a body panel, a door or a painted, black or satin plastic bumper, then it sounds as fibreglass", () => {
    for (const part of [MAT.CAR_PAINT, MAT.BUMPER_PAINTED, MAT.BUMPER_BLACK, MAT.BUMPER_SATIN]) expect(struck(part)[0], `material ${part}`).toBe("fibreglass");
  });

  it("when it is a chrome bumper (a muscle car's or a pickup's), then it sounds as steel, and the other car's panel as fibreglass", () => {
    expect(struck(MAT.BUMPER_CHROME)).toEqual(["steel", "fibreglass"]);
  });

  it("when it is a wheel, or anything under the floor pan, then it sounds as steel", () => {
    expect(struck(MAT.TYRE)[0], "a wheel").toBe("steel");
    expect(struck(MAT.CAR_PAINT, 0.1)[0], "the underbody").toBe("steel");
    expect(struck(MAT.CAR_PAINT, 0.2)[0], "just over the floor pan").toBe("fibreglass");
  });

  it("when a car meets a wall, then the part is read at bumper height in its rest frame: a chrome bumper is steel and a panel fibreglass, whatever the contact's height or the car's class lift", () => {
    for (const lift of [0, 0.87]) {
      for (const [part, mat] of [[MAT.BUMPER_CHROME, "steel"], [MAT.CAR_PAINT, "fibreglass"]] as const) {
        const { sink, cars, feed, frame } = setup();
        cars[0]!.part = part;
        cars[0]!.lift = lift;
        feed.wall(cars[0]!, 12, 5, 99, 6, "concrete");
        frame();
        expect(sink.hits[0]!.a, `part ${part}, lift ${lift} m`).toBe(mat);
        expect(sink.hits[0]!.b).toBe("concrete");
      }
    }
  });

  it("when a car slides on a wall with its panel, then the scrape is fibreglass on the wall: the two panels of two cars scratch, the wall grinds", () => {
    const { sink, cars, feed, frame } = setup();
    cars[0]!.velocity.set(0, 0, 4);
    feed.wall(cars[0]!, 3, 0, 0, 0, "concrete");
    frame();
    expect([sink.scrapes[0]!.a, sink.scrapes[0]!.b]).toEqual(["fibreglass", "concrete"]);
  });
});

/** A wall's contact lies up to this far (m) in from a bumper's face: at it, or the car pressed into it. */
const PRESSED_M = 0.05;

describe("given a real car of every style", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when a ${id}'s nose or tail meets a wall, at its face or pressed ${PRESSED_M * 100} cm in, then the part read is its bumper`, () => {
      const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
      assignClass(car, STYLE_CLASS[id]);
      car.group.updateMatrixWorld(true);
      const read: MaterialId[] = [];
      const surfaceAt = car.surfaceAt.bind(car);
      car.surfaceAt = (rest) => {
        const part = surfaceAt(rest);
        read.push(part);
        return part;
      };
      const { front, rear } = CAR_STYLES[id].bumpers;
      const [nose, tail] = [car["bumperBoxes"][0]!.max.z, car["bumperBoxes"][1]!.min.z];
      const { feed } = setup();
      for (const [spec, face] of [[front, nose], [front, nose - PRESSED_M], [rear, tail], [rear, tail + PRESSED_M]] as const) {
        feed.wall(car, 12, 0, 0, face, "concrete");
        expect(read.pop(), `${id}: the part a wall meets at z ${face.toFixed(3)}`).toBe(bumperMaterialId(spec.trim));
      }
    });
  }
});

describe("given a real muscle car", () => {
  /** A muscle car (chrome bumpers) standing at the origin, and the class lift its rest frame takes off. */
  const muscle = (): { car: DeformableCar; lift: number } => {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "coupe");
    assignClass(car, STYLE_CLASS.coupe);
    car.group.updateMatrixWorld(true);
    return { car, lift: cageLift(car) };
  };

  it("when a pair contact lands on its front bumper and on its door, then the bumper reads steel and the door fibreglass; a wall at its nose reads steel too", () => {
    const { car, lift } = muscle();
    const nose = car["bumperBoxes"][0]!;
    const noseWorld = new THREE.Vector3(0, (nose.min.y + nose.max.y) / 2 + lift, nose.max.z - 0.01);
    const doorWorld = new THREE.Vector3(CAR_STYLES.coupe.dims.width / 2 - 0.05, 0.55 + lift, 0);
    const hit = (at: THREE.Vector3): SoundMat => {
      const { sink, feed, frame } = setup();
      feed.pair(car, makeCar(), { impulse: 14, contact: at, normal: { x: 0, y: 0, z: 1 } });
      frame();
      return sink.hits[0]!.a;
    };
    expect(hit(noseWorld), "the bumper").toBe("steel");
    expect(hit(doorWorld), "the door").toBe("fibreglass");
    const { sink, feed, frame } = setup();
    feed.wall(car, 12, noseWorld.x, 0, noseWorld.z, "concrete");
    frame();
    expect(sink.hits[0]!.a, "the nose at a wall").toBe("steel");
  });
});

describe("given a car that lies on its roof", () => {
  it("when it slides at 6 m/s with no slide counted (a guest's car runs no sim), then its body scrapes the ground every frame, fibreglass (its roof) on the surface, and stops when it stops", () => {
    const { sink, cars, frame } = setup();
    cars[0]!.group.matrixWorld.elements[5] = -1;
    cars[0]!.wheelsDown = 0;
    cars[0]!.velocity.set(6, 0, 0);
    for (let f = 0; f < 5; f++) frame();
    expect(sink.scrapes.length, "scrapes in five frames").toBe(5);
    expect(sink.scrapes[0]!.a).toBe("fibreglass");
    expect(sink.scrapes[0]!.speed).toBe(6);
    cars[0]!.velocity.set(0, 0, 0);
    for (let f = 0; f < 4; f++) frame();
    const before = sink.scrapes.length;
    for (let f = 0; f < 5; f++) frame();
    expect(sink.scrapes.length, "none four frames after it stopped").toBe(before);
  });

  it("when it is upright on two wheels and moves at 6 m/s but the sim counted no slide on the world, then nothing scrapes: a paint episode against another car or a wall is no ground scrape", () => {
    const { sink, cars, frame } = setup();
    cars[0]!.wheelsDown = 3;
    cars[0]!.velocity.set(6, 0, 0);
    for (let f = 0; f < 5; f++) frame();
    expect(sink.scrapes.length).toBe(0);
  });

  it("when it drags its underside upright on two wheels and the sim counts a slide each frame, then its steel scrapes the ground, and stops when the count stops", () => {
    const { sink, cars, frame } = setup();
    cars[0]!.wheelsDown = 3;
    cars[0]!.velocity.set(6, 0, 0);
    for (let f = 0; f < 3; f++) {
      cars[0]!.bodySlides++;
      frame();
    }
    expect(sink.scrapes.length, "scrapes while counted").toBeGreaterThanOrEqual(3);
    expect(sink.scrapes[0]!.a).toBe("steel");
    for (let f = 0; f < 4; f++) frame();
    const before = sink.scrapes.length;
    for (let f = 0; f < 5; f++) frame();
    expect(sink.scrapes.length, "none four frames after the count stopped").toBe(before);
  });
});

describe("given cars that slide along each other or a wall", () => {
  it("when two cars press and slide at 3 m/s, then a scrape follows each frame while they touch and carries a hit-free force", () => {
    const { sink, cars, feed, frame } = setup();
    cars[0]!.velocity.set(0, 0, 3);
    const touch = pairHit(0.5);
    for (let f = 0; f < 4; f++) {
      feed.pair(cars[0]!, cars[1]!, touch);
      frame();
    }
    expect(sink.hits.length, "a graze is no hit").toBe(0);
    expect(sink.scrapes.length).toBe(4);
    expect(sink.scrapes[0]!.speed).toBeCloseTo(3, 9);
    expect(sink.scrapes[0]!.force).toBeGreaterThan(0);
    expect(sink.scrapes[0]!.force).toBeLessThanOrEqual(1);
    expect(new Set(sink.scrapes.map((s) => s.id)).size, "one contact").toBe(1);
  });

  it("when more contacts slide at once than the scrape budget, then only the hardest pressed scrape", () => {
    const { sink, feed, frame } = setup();
    for (let k = 0; k < VOICES.scrapes + 2; k++) {
      const car = makeCar();
      car.velocity.set(0, 0, 4);
      feed.wall(car, 1 + k, 0, 0, 0, "concrete");
    }
    frame();
    expect(sink.scrapes.length).toBe(VOICES.scrapes);
    expect(Math.min(...sink.scrapes.map((s) => s.force))).toBeGreaterThan(0.25 + 0.75 * (2 / 20) - 1e-9);
  });
});

describe("given a pane that breaks with no contact reported", () => {
  it("when it cracks, then a glass-on-glass hit at the pane is heard, and a shatter is louder", () => {
    const { sink, cars, frame } = setup();
    cars[0]!.bits = 1;
    frame();
    cars[0]!.bits = 1 | (2 << 2);
    frame();
    expect(sink.hits.map((h) => [h.a, h.b])).toEqual([["glass", "glass"], ["glass", "glass"]]);
    expect(sink.hits[1]!.impulse).toBeGreaterThan(sink.hits[0]!.impulse);
    expect([sink.hits[1]!.x, sink.hits[1]!.y, sink.hits[1]!.z]).toEqual([3, 1, 4]);
  });
});

describe("given a pile-up of hits in one frame", () => {
  it("when thirty hits of rising impulse land beside the listener, then at most six are heard and they are the hardest", () => {
    const { sink, feed, frame } = setup();
    for (let k = 0; k < 30; k++) feed.wall(makeCar(), 2 + k, 0, 0, 0, "concrete");
    frame();
    expect(sink.hits.length).toBe(6);
    expect(Math.min(...sink.hits.map((h) => h.impulse))).toBe(26);
  });

  it("when ten faint hits beside the listener meet ten hard ones 300 m away, then the six played are the near ones", () => {
    const { sink, feed, frame } = setup();
    for (let k = 0; k < 10; k++) feed.wall(makeCar(), 5, 1, 0, 0, "concrete");
    for (let k = 0; k < 10; k++) feed.wall(makeCar(), 40, 300, 0, 0, "concrete");
    frame();
    expect(sink.hits.length).toBe(6);
    expect(sink.hits.every((h) => h.impulse === 5)).toBe(true);
  });

  it("when a hard hit lands 500 m off, then it is not played at all", () => {
    const { sink, feed, frame } = setup();
    feed.wall(makeCar(), 90, 500, 0, 0, "concrete");
    frame();
    expect(sink.hits.length).toBe(0);
  });
});
