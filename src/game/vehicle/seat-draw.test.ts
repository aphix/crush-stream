import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { SEAT_TEXELS, SEAT_TEXTURE_WIDTH, SeatDraw } from "./seat-draw.ts";
import { NO_MOTION } from "./seat-motion.ts";

/** A variant of `triangles` triangles whose every vertex carries `mark` in its x, so a copy that landed in the wrong place shows. */
function variant(triangles: number, mark: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const verts = triangles * 3;
  const position = new Float32Array(verts * 3);
  for (let v = 0; v < verts; v++) position[v * 3] = mark + v / 1000;
  g.setAttribute("position", new THREE.BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(verts * 3).fill(1), 3));
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(verts * 2), 2));
  g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  g.setIndex(Array.from({ length: verts }, (_, i) => i));
  return g;
}

const VARIANTS = [variant(2, 1), variant(3, 2), variant(1, 3)];
const WHITE = new THREE.Color(1, 1, 1);

function sync(draw: SeatDraw, seats: readonly number[]): void {
  draw.begin();
  for (const s of seats) draw.put(s, new THREE.Matrix4(), WHITE);
  draw.end();
}

/** The draw's geometry as a fresh draw packs the same seats, read as arrays: what a rebuild must leave in the buffers. */
function packedFresh(seats: readonly number[]): { position: Float32Array; seat: Float32Array; index: Uint32Array } {
  const draw = new SeatDraw(VARIANTS, new THREE.MeshBasicMaterial(), 16, "none");
  sync(draw, seats);
  return buffers(draw);
}

function buffers(draw: SeatDraw): { position: Float32Array; seat: Float32Array; index: Uint32Array } {
  const g = draw.mesh.geometry;
  const used = g.drawRange.count;
  return { position: (g.getAttribute("position").array as Float32Array).slice(0, used * 3), seat: (g.getAttribute("seat").array as Float32Array).slice(0, used), index: (g.index!.array as Uint32Array).slice(0, used) };
}

/** Three has uploaded every buffer of the draw: what its draws do, each calling back. */
function uploaded(draw: SeatDraw): void {
  const g = draw.mesh.geometry;
  for (const name of Object.keys(g.attributes)) (g.getAttribute(name) as THREE.BufferAttribute).onUploadCallback();
  g.index!.onUploadCallback();
}

const rangeOf = (draw: SeatDraw): { start: number; count: number } => (draw.mesh.geometry.getAttribute("position") as THREE.BufferAttribute).updateRanges[0]!;

type Seat = { variant: number; matrix: THREE.Matrix4 };

const seatAt = (x: number, variant = 0): Seat => ({ variant, matrix: new THREE.Matrix4().makeTranslation(x, 0, 0) });

/** One render of drawn frame `frame` packs `seats`. */
function render(draw: SeatDraw, frame: number, seats: readonly Seat[]): void {
  draw.begin(frame);
  for (const { variant, matrix } of seats) draw.put(variant, matrix, WHITE);
  draw.end();
}

/** Each row's x now and as the velocity pass reads last frame's. */
function xs(draw: SeatDraw, rows: number): { now: number[]; last: number[] } {
  const read = (texture: THREE.DataTexture): number[] => Array.from({ length: rows }, (_, row) => new THREE.Matrix4().fromArray(texture.image.data as Float32Array, row * SEAT_TEXELS * 4).elements[12]);
  return { now: read(draw.texture), last: read(draw["lastTexture"]()) };
}

const seatDraw = (): SeatDraw => new SeatDraw(VARIANTS, new THREE.MeshBasicMaterial(), 16, "none");

describe("given a draw whose last frame the upscaler reads", () => {
  it("when one seat of two moves and then stops, then the moved one's last place is where the frame before drew it, the still one's is where it stands, and a frame later neither has moved", () => {
    const draw = seatDraw();
    const [moving, still] = [seatAt(1), seatAt(10)];
    render(draw, 1, [moving, still]);
    moving.matrix.setPosition(3, 0, 0);
    render(draw, 2, [moving, still]);
    expect(xs(draw, 2)).toEqual({ now: [3, 10], last: [1, 10] });
    render(draw, 3, [moving, still]);
    expect(xs(draw, 2)).toEqual({ now: [3, 10], last: [3, 10] });
  });

  it("when a frame's shadow pass packs the draw a second time, then a moved seat's last place is still the frame before's", () => {
    const draw = seatDraw();
    const moving = seatAt(1);
    render(draw, 1, [moving]);
    render(draw, 1, [moving]);
    moving.matrix.setPosition(3, 0, 0);
    render(draw, 2, [moving]);
    render(draw, 2, [moving]);
    expect(xs(draw, 1)).toEqual({ now: [3], last: [1] });
  });

  it("when a row takes another car's seat or another part, then it starts where it stands", () => {
    const draw = seatDraw();
    const changing = seatAt(1);
    render(draw, 1, [changing, seatAt(10)]);
    changing.matrix.setPosition(3, 0, 0);
    render(draw, 2, [{ ...changing, variant: 1 }, seatAt(20)]);
    expect(xs(draw, 2)).toEqual({ now: [3, 20], last: [3, 20] });
  });

  it("when a seat is away for a frame, or a native frame is drawn between two upscaled ones, then it starts where it stands", () => {
    for (const between of [{ frame: 2, shown: false }, { frame: NO_MOTION, shown: true }]) {
      const draw = seatDraw();
      const seat = seatAt(1);
      render(draw, 1, [seat]);
      render(draw, between.frame, between.shown ? [seat] : []);
      seat.matrix.setPosition(3, 0, 0);
      render(draw, 3, [seat]);
      expect(xs(draw, 1), `after frame ${between.frame}`).toEqual({ now: [3], last: [3] });
    }
  });

  it("when a field rests, then last frame's rows are uploaded no more", () => {
    const draw = seatDraw();
    const seat = seatAt(1);
    for (const frame of [1, 2]) render(draw, frame, [seat]);
    const { version } = draw["lastTexture"]();
    for (const frame of [3, 4]) render(draw, frame, [seat]);
    expect(draw["lastTexture"]().version).toBe(version);
  });
});

describe("given a draw on the WebGL renderer", () => {
  it("when its seats move, rest and move, then only a sync that moved one uploads, the packed seats' own texels, and no texture of last frame's is made", () => {
    const draw = seatDraw();
    const seats = [seatAt(1), seatAt(10)];
    const uploads: number[] = [];
    for (const x of [1, 3, 3, 5]) {
      seats[0]!.matrix.setPosition(x, 0, 0);
      const before = draw.texture.version;
      render(draw, NO_MOTION, seats);
      uploads.push(draw.texture.version - before);
    }
    expect(uploads, "uploads a sync").toEqual([1, 1, 0, 1]);
    expect(draw.texture.updateRanges.map(({ start, count }) => `${start}+${count}`).join(), "floats sent").toBe(`0+${2 * SEAT_TEXELS * 4}`);
    expect(draw.texture.image.data!.length, "floats held: sixteen seats' one row").toBe(SEAT_TEXTURE_WIDTH * 4);
    expect(draw["motion"], "last frame's rows").toBeNull();
  });
});

describe("given a draw whose second seat of three draws a bent copy of its variant", () => {
  const bentCopy = (): THREE.BufferGeometry => {
    const bent = variant(3, 7);
    bent.setIndex(VARIANTS[1]!.index);
    return bent;
  };
  function pack(draw: SeatDraw, own: THREE.BufferGeometry | null): void {
    draw.begin();
    for (const s of [0, 1, 2]) draw.put(s, new THREE.Matrix4(), WHITE, undefined, s === 1 ? own : null);
    draw.end();
  }

  // mutation: sed -i '/^      (position.array as Float32Array).set(places.array, start \* 3);/d' src/game/vehicle/seat-draw.ts
  it("when the copy is written again, then only its own vertices are sent, where it now has them; packed unchanged, nothing is", () => {
    const draw = seatDraw();
    const bent = bentCopy();
    pack(draw, bent);
    uploaded(draw);
    const places = bent.getAttribute("position") as THREE.BufferAttribute;
    const drawn = draw.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const before = drawn.version;
    pack(draw, bent);
    expect(drawn.version, "sent with nothing written").toBe(before);
    places.setX(0, 42);
    places.needsUpdate = true;
    pack(draw, bent);
    // The first seat holds 6 vertices, the bent one 9.
    expect([rangeOf(draw).start, rangeOf(draw).count], "first float sent, and how many").toEqual([18, 27]);
    expect(drawn.getX(6), "the vertex moved").toBe(42);
  });

  // mutation: sed -i 's/    return this.packed\[i\] === this.built\[i\] && this.packedOwn\[i\] === this.builtOwn\[i\];/    return this.packed[i] === this.built[i];/' src/game/vehicle/seat-draw.ts
  it("when the seat goes back to its variant, then the buffers equal a fresh pack's", () => {
    const draw = seatDraw();
    pack(draw, bentCopy());
    expect(firstMismatch(buffers(draw).position, packedFresh([0, 1, 2]).position), "the control: bent, they do not").not.toBeUndefined();
    pack(draw, null);
    expect(firstMismatch(buffers(draw).position, packedFresh([0, 1, 2]).position), "positions").toBeUndefined();
  });
});

describe("given a draw whose packed seats change from the middle", () => {
  it("when its third seat changes variant, then only the vertices from that seat on are written for upload and the buffers equal a fresh pack's", () => {
    const draw = new SeatDraw(VARIANTS, new THREE.MeshBasicMaterial(), 16, "none");
    sync(draw, [0, 1, 2, 0]);
    uploaded(draw);
    sync(draw, [0, 1, 0, 0, 2]);
    // Seats 0 and 1 hold 6 + 9 = 15 vertices, unchanged.
    expect(rangeOf(draw).start, "first float written").toBe(15 * 3);
    const fresh = packedFresh([0, 1, 0, 0, 2]);
    const now = buffers(draw);
    expect(firstMismatch(now.position, fresh.position), "positions").toBeUndefined();
    expect(firstMismatch(now.seat, fresh.seat), "seat rows").toBeUndefined();
    expect(firstMismatch(now.index, fresh.index), "indices").toBeUndefined();
  });

  it("when two rebuilds come before the draw that uploads them, then the range still starts at the first of them", () => {
    const draw = new SeatDraw(VARIANTS, new THREE.MeshBasicMaterial(), 16, "none");
    sync(draw, [0, 1, 2, 0]);
    uploaded(draw);
    sync(draw, [0, 2, 2, 0]);
    sync(draw, [0, 2, 2, 0, 1]);
    expect(rangeOf(draw).start, "after the first change, at seat 1").toBe(6 * 3);
    const fresh = packedFresh([0, 2, 2, 0, 1]);
    expect(firstMismatch(buffers(draw).position, fresh.position), "positions").toBeUndefined();
  });

  it("when seats only leave the end, then nothing is marked for upload and the draw shrinks", () => {
    const draw = new SeatDraw(VARIANTS, new THREE.MeshBasicMaterial(), 16, "none");
    sync(draw, [0, 1, 2]);
    uploaded(draw);
    const position = draw.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const before = position.version;
    sync(draw, [0, 1]);
    expect(position.version, "no upload").toBe(before);
    expect(draw.triangles, "triangles billed").toBe(5);
  });
});
