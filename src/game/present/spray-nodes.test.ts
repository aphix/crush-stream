import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { vec3 } from "three/tsl";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";
import { compileHooks } from "../vehicle/car-detail-map.test-util.ts";
import { carLookOf } from "../vehicle/car-look-stack.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { CAR_SPRAY } from "../vehicle/spray-box.ts";
import { type GlslValue, glslProgram } from "./glsl-run.test-util.ts";
import { type NodeValue, nodesUnder, valueOf } from "./node-graph.test-util.ts";
import { applySpray, SprayBitmap, sprayUniforms } from "./spray.ts";
import { provideSprayNodes } from "./spray-nodes.ts";

type Lanes = readonly number[];
const lanes = (value: GlslValue | NodeValue | undefined): Lanes => (typeof value === "object" ? (value as Lanes) : [Number(value)]);

/** What a pixel spans of the paint (m): at arm's length, where droplets go over into the picture, and down the street. */
const SPANS = { near: 0.0005, between: 0.0018, far: 0.004 } as const;
/** A stretch of the left flank across the edge of the puff below where it runs aslant, in steps of a fiftieth of a texel. */
const EDGE = Array.from({ length: 400 }, (_, at): Lanes => [-0.95, 0.9 + 0.0007 * (at % 7), 0.05 + at * 0.0003]);

provideSprayNodes();

/** `glsl` as the compiler reads it with none of its switches defined. */
function withNoneDefined(glsl: string): string {
  const inner = glsl.replace(/#ifdef \w+\n([^#]*)(?:#else\n([^#]*))?#endif\n/, (_all, _then, other = "") => other);
  return inner === glsl ? glsl : withNoneDefined(inner);
}

/** A flank with one puff of paint on it, whose edge is a staircase of texels, read by both shaders: the paint's share and red (0..1) over a black car at `point`, a pixel spanning `span` m. */
function sprayedFlank() {
  const bitmap = new SprayBitmap(CAR_SPRAY);
  bitmap.spray(new THREE.Vector3(-0.95, 0.8, 0), new THREE.Vector3(-1, 0, 0), 0.15, bitmap.inkOf(0xff0000), () => 0);
  const { w, h } = CAR_SPRAY;
  const texel = (x: number, y: number, lane: number): number => bitmap.rgba[4 * (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) + lane]! / 255;
  const picture = (uv: Lanes): Lanes => {
    const [x, y] = [uv[0]! * w - 0.5, uv[1]! * h - 0.5];
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const across = (row: number, lane: number): number => texel(i, row, lane) * (1 - x + i) + texel(i + 1, row, lane) * (x - i);
    return [0, 1, 2, 3].map((lane) => across(j, lane) * (1 - y + j) + across(j + 1, lane) * (y - j));
  };
  const material = new THREE.MeshStandardMaterial();
  applySpray(material, sprayUniforms(CAR_SPRAY, bitmap.texture, 1), "", "vSprayP = position;\nvSprayN = normal;\nvSprayRow = 0.0;", "row");

  let span: number = SPANS.far;
  const { fragmentShader, uniforms } = compileHooks(material);
  const patch = withNoneDefined(fragmentShader.slice(fragmentShader.indexOf("uniform vec3 sprayMin"), fragmentShader.indexOf("void main() {")));
  const read = (_map: GlslValue, uv: GlslValue): GlslValue => picture(lanes(uv));
  const run = glslProgram(`${patch}\nvoid main() { vec4 seen = sprayTexel(); }`, { texture2D: read, textureLod: read, textureSize: () => [w, h], dFdx: () => [span, 0, 0], dFdy: () => [0, span, 0] });
  const handed = { sprayMap: 0, vSprayRow: 0, vSprayN: [-1, 0, 0], sprayRows: 1, sprayWindow: uniforms.sprayWindow!.value.toArray(), sprayMin: uniforms.sprayMin!.value.toArray(), spraySpan: uniforms.spraySpan!.value.toArray(), sprayFaces: uniforms.sprayFaces!.value.map((face: THREE.Vector4) => face.toArray()) };

  const node = new MeshStandardNodeMaterial();
  applyNodePatches(material, node);
  const graph: Node = carLookOf(node).colours[0]!.apply(vec3(0));
  for (const part of nodesUnder(graph)) if (Reflect.get(part, "updateType") === "object") Reflect.apply(part.update, part, [{ material }]);
  const held = (point: Lanes): Readonly<Record<string, Lanes>> => ({ position: point, normal: [-1, 0, 0] });

  return {
    picture: (point: Lanes): Lanes => {
      const [x, y, fw, fh] = CAR_SPRAY.faces[0]!;
      return picture([(x + ((point[2]! + 2.35) / 4.7) * fw) / w, (y + (point[1]! / 1.6) * fh) / h]);
    },
    onWebGl: (point: Lanes, at: number): Lanes => {
      span = at;
      return lanes(run({ ...handed, vSprayP: point })("seen"));
    },
    onWebGpu: (point: Lanes, at: number): Lanes =>
      lanes(
        valueOf(graph, (part, work) => {
          if (part.type === "AttributeNode") return held(point)[String(Reflect.get(part, "_attributeName"))];
          if (part.type === "MathNode" && String(Reflect.get(part, "method")).startsWith("dFd")) return [at, 0, 0];
          if (part.type === "TextureSizeNode") return [w, h];
          return part.type === "TextureNode" ? picture(lanes(work(Reflect.get(part, "uvNode") as Node))) : undefined;
        }),
      ),
  };
}

describe("given the edge of a puff of paint on a car's flank", () => {
  const flank = sprayedFlank();
  /** How many of the points along the edge are neither bare nor painted, but a blend of the two. */
  const blends = (read: (point: Lanes) => Lanes): number => EDGE.filter((point) => read(point)[3]! > 0.02 && read(point)[3]! < 0.98).length;

  // mutation: sed -i 's/(texel + 0.5 + smoothstep(/(at + 0.5 + 0.0 * smoothstep(/' src/game/present/spray.ts
  it("when it is seen at arm's length, then it is crisp where the picture's texels ran into each other: at most two thirds as many points are a blend", () => {
    const plain = blends(flank.picture);
    expect(plain, "control: points of the picture's own that are a blend").toBeGreaterThan(20);
    expect(blends((point) => flank.onWebGl(point, SPANS.near))).toBeLessThan((plain * 2) / 3);
  });

  // mutation: sed -i 's/  float near = 1.0 - smoothstep/  float near = 1.0 + 0.0 * smoothstep/' src/game/present/spray.ts
  it("when it is seen from down the street, then it is the picture as it is, so nothing shimmers", () => {
    const off = EDGE.map((point) => Math.abs(flank.onWebGl(point, SPANS.far)[0]! - flank.picture(point)[0]!));
    expect(Math.max(...off)).toBeLessThan(1e-9);
  });

  // mutation: sed -i 's/vec2(sprayNoise(cells, 1), sprayNoise(cells, 2))/vec2(sprayNoise(cells, 1), sprayNoise(cells, 3))/' src/game/present/spray-nodes.ts
  // mutation: sed -i 's/smoothstep(SPRAY_DROPS.whole, SPRAY_DROPS.gone, /smoothstep(SPRAY_DROPS.whole, 2 * SPRAY_DROPS.gone, /' src/game/present/spray-nodes.ts
  it("when WebGPU draws it, then every point of it is as red as WebGL draws it, near, between and far", () => {
    for (const [name, span] of Object.entries(SPANS)) {
      const off = EDGE.map((point) => Math.abs(flank.onWebGl(point, span)[0]! - flank.onWebGpu(point, span)[0]!));
      expect(Math.max(...off), `${name}: the furthest apart`).toBeLessThan(1e-6);
    }
  });
});
