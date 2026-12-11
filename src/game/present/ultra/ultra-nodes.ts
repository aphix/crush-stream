import type { Node, NodeBuilder, NodeMaterial, TextureNode } from "three/webgpu";
import type * as THREE from "three";
import { asNode } from "../../vehicle/car-look-stack.ts";
import { materialProperty } from "../../vehicle/node-parts.ts";
import { isDressed, ULTRA_REPEAT, ULTRA_SURFACE_NODE_PATCH } from "./ultra-patch.ts";

type UvOf = (texture: TextureNode, builder: NodeBuilder) => Node | null | undefined;

function isUvOf(value: unknown): value is UvOf {
  return typeof value === "function";
}

/** three's typings leave a builder's context unknown; the context is the plain object the nodes read `getUV` and the like from. */
function hasPlainContext(builder: NodeBuilder): builder is NodeBuilder & { context: Record<string, unknown> } {
  return typeof builder.context === "object" && builder.context !== null;
}

/**
 * A dressed surface's photographs (colour, normals, occlusion, roughness) tile by `userData.ultraRepeat` on top of whatever uv the material's own graph gives its maps
 * (a sidewalk slab's ground point): one GPU texture per photograph serves every surface, where WebGL gives each tiling a texture clone with its own repeat.
 */
function surfaceNodes(node: NodeMaterial, source: THREE.Material): void {
  if (!isDressed(source)) return;
  const repeat = materialProperty(`userData.${ULTRA_REPEAT}`, "float");
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  // The first map read is the diffuse colour's, after every patch has set its uv (a patch's own setup runs before this one).
  node.setupDiffuseColor = (builder) => {
    if (hasPlainContext(builder)) {
      const own = builder.context.getUV;
      builder.context.getUV = (texture: TextureNode, forBuilder: NodeBuilder) => asNode((isUvOf(own) ? own(texture, forBuilder) : null) ?? texture.getDefaultUV(), "vec2").mul(repeat);
    }
    stockDiffuse(builder);
  };
}

/** Gives the dressed surfaces their node graph; called when the WebGPU path boots. */
export function provideUltraNodes(): void {
  ULTRA_SURFACE_NODE_PATCH.provide(surfaceNodes);
}
