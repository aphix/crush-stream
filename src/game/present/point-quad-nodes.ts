import * as THREE from "three";
import { attribute, cameraProjectionMatrix, float, max, modelViewMatrix, screenSize, vec2, vec4 } from "three/tsl";
import { SpriteNodeMaterial } from "three/webgpu";
import { asNode } from "../vehicle/car-look-stack.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { POINT_QUADS, type PointQuads, type PointSet } from "../vehicle/point-quads.ts";

/** Where a point's position is on its quad's geometry, whose own `position` is the quad's corners. */
export const POINT_AT = "pointAt";

const UNIT_UP = vec4(0, 1, 0, 0);

/** A unit quad whose instances read the points' own attributes, so what the points upload is what the quads draw. */
function quadOver(points: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  const corners = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(corners.index);
  geometry.setAttribute("position", corners.getAttribute("position"));
  geometry.setAttribute("uv", corners.getAttribute("uv"));
  for (const [name, each] of Object.entries(points.attributes)) geometry.setAttribute(name === "position" ? POINT_AT : name, each);
  return geometry;
}

/** The quads of a set of points: the points' sprite, colour and opacity, moved by whatever patch their material wears (a fountain's flight, which may also scale a quad away). */
function quadsOf(points: PointSet): PointQuads {
  const look = points.material;
  const { map, opacity, transparent, blending, depthWrite, vertexColors } = look;
  const material = Object.assign(new SpriteNodeMaterial(), { map, opacity, transparent, blending, depthWrite, vertexColors });
  // The points' own, not copies: a pool turns its glow and its clock while it is drawn.
  material.color = look.color;
  material.userData = look.userData;
  material.positionNode = attribute(POINT_AT, "vec3");
  applyNodePatches(look, material);
  // `gl_PointSize` in three's points shader is `size` over the depth, at half the target's height a unit; a point is never under one pixel. In metres of the quad:
  const pixel = modelViewMatrix.mul(vec4(asNode(material.positionNode, "vec3"), 1)).z.mul(-2).div(screenSize.y);
  const metres = max(look.size, pixel).div(cameraProjectionMatrix.mul(UNIT_UP).y);
  const shown = material.scaleNode === null ? float(1) : asNode(material.scaleNode, "float");
  material.scaleNode = vec2(metres.mul(shown));
  const quads = new THREE.Mesh(quadOver(points.geometry), material);
  quads.frustumCulled = false;
  // A ray knows nothing of the instances: it would hit one plain square at the world's origin.
  quads.raycast = () => {};
  return quads;
}

/** Gives every set of points its WebGPU draw; called when the WebGPU path boots. */
export function providePointQuads(): void {
  POINT_QUADS.make = quadsOf;
}
