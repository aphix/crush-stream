import * as THREE from "three";
import { cubeTexture } from "three/tsl";
import { NodeMaterialObserver } from "three/webgpu";

/** three's record of a texture: a draw lit by it is refreshed when the version is not the one it last saw, whichever texture that was of. */
type TextureRecord = { _version: number };
const RECORD_OF: (texture: THREE.Texture) => TextureRecord = Reflect.get(NodeMaterialObserver.prototype, "getTextureData");

/**
 * The scene's environment as one node that takes whatever `scene.environment` holds. three makes a node of each environment and keys every lit shader by it, so the day's sky, the night's and
 * Ultra's each built the whole scene's shaders again; read through one node, a change of environment binds another texture and builds none.
 */
export class SceneEnvironment {
  private readonly node = cubeTexture(new THREE.CubeTexture());
  private held: THREE.Texture | null = null;
  /** The highest version a draw can have seen. */
  private version = 0;

  /** Before each draw and compile of `scene`: its node reads its environment as it now is. */
  follow(scene: THREE.Scene): void {
    const { environment } = scene;
    if (environment === this.held) return;
    // three raises a disposed texture's version itself.
    if (this.held !== null) this.version = Math.max(this.version, RECORD_OF(this.held)._version);
    this.held = environment;
    Reflect.set(scene, "environmentNode", environment === null ? null : this.node);
    if (environment === null) return;
    Reflect.set(this.node, "value", environment);
    RECORD_OF(environment)._version = ++this.version;
  }
}
