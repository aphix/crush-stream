import * as THREE from "three";
import { SkidMarks, type MarkRenderer } from "./engine-marks.ts";
import { SNOW_SIZE_ATTRIBUTE } from "./snow-tracks.ts";

type Point = readonly [number, number, number];

/** A camera at `eye` that looks at `at` through the game's usual lens. */
export function lensAt(eye: Point, at: Point): THREE.PerspectiveCamera {
  const lens = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 500);
  lens.position.set(...eye);
  lens.lookAt(...at);
  lens.updateMatrixWorld();
  return lens;
}

/** A quad drawn into the fine window: its middle, and how much of the deepest print it draws there. */
type DrawnQuad = { x: number; z: number; left: number };

export type WatchedMarks = { marks: SkidMarks; renderer: MarkRenderer; seen: { quads: DrawnQuad[]; fades: number } };

/** A mark map on a wide course that keeps no texels, but tells what is drawn into its fine window: `quads` since they were last emptied, and `fades`, the steps it has lost. */
export function watchedMarks(): WatchedMarks {
  const marks = new SkidMarks(1);
  marks.setResolution(2048);
  marks.setBounds(-300, -300, 300, 300);
  const seen: WatchedMarks["seen"] = { quads: [], fades: 0 };
  const { stamp } = marks["fine"];
  const at = stamp.geometry.getAttribute("position");
  const size = stamp.geometry.getAttribute(SNOW_SIZE_ATTRIBUTE);
  const middle = (quad: number, axis: 0 | 2): number => [0, 1, 2, 3].reduce((sum, corner) => sum + at.array[(quad * 4 + corner) * 3 + axis]!, 0) / 4;
  let target: THREE.WebGLRenderTarget | null = null;
  const renderer: MarkRenderer = {
    autoClear: true,
    getRenderTarget: () => null,
    setRenderTarget: (to) => void (target = to as THREE.WebGLRenderTarget | null),
    getClearColor: (colour) => colour,
    getClearAlpha: () => 1,
    setClearColor: () => {},
    clear: () => {},
    render: () => {
      if (target === null || target !== marks["fine"].rt) return;
      for (let quad = 0; stamp.visible && quad < stamp.geometry.drawRange.count / 6; quad++) seen.quads.push({ x: middle(quad, 0), z: middle(quad, 2), left: size.getZ(quad * 4) - size.getW(quad * 4) });
      if (marks["fade"].visible) seen.fades += Math.round(marks["uFade"].value.x * 255);
    },
  };
  return { marks, renderer, seen };
}
