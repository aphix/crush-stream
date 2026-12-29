import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CarStage, openGame, ViewPort } from "./trace-core.mjs";

const SIZE = 256;
/** The left flank from the door's rear edge to the tail (m), seen square on. */
const VIEW = { half: 0.8, y: 0.7, z: -1.3 };
const CM2_PER_PIXEL = ((200 * VIEW.half) / SIZE) ** 2;
/** White, so what turns dark stands apart. */
const PAINT = 0xf4f4f4;
/** 8-bit level under which a pixel is the under-panel's dark steel and not paint in the shade. */
const DARK = 70;
/** A panel opened this little (hinge value) stands a centimetre or two off the body. */
const LOOSE = 0.05;
/** The most the opened shut line may show dark (cm²): 73 and 139 measured, 667 and 1621 with the primer blended over the triangles beside the panel, 246 and 276 where the shell leaves out the triangles whose corners are all its own. */
const MAX_DARK_CM2 = { quarterL: 110, archRL: 180 };
/** The least of it: under this no panel opened, or the camera missed the car. */
const MIN_DARK_CM2 = 20;

describe("given a white sedan with one side panel barely loose", () => {
  // mutation: sed -i 's/ - vPrimerTone\.y \* (1\.0 - smoothstep(${WHOLLY_DARK\.join(", ")}, vPrimerTone\.x))//' src/game/vehicle/car-materials.ts
  it("when its flank is drawn, then the dark under-panel shows in the opened shut line alone, not over the skin beside the panel", async () => {
    const game = await openGame();
    const port = new ViewPort(game, SIZE, SIZE);
    const stage = new CarStage(game, PAINT);
    const camera = new THREE.OrthographicCamera(-VIEW.half, VIEW.half, VIEW.half, -VIEW.half, 0.1, 10);
    const dark = {};
    for (const name of Object.keys(MAX_DARK_CM2)) {
      stage.build("sedan", game.STYLE_CLASS.sedan);
      const { car } = stage;
      const at = car.group.localToWorld(new THREE.Vector3(0, VIEW.y, VIEW.z));
      camera.position.copy(car.group.localToWorld(new THREE.Vector3(-4, VIEW.y, VIEW.z)));
      camera.lookAt(at);
      const shut = port.draw(stage.scene, camera);
      const part = car.parts.find((p) => p.name === name);
      part.hingeT = LOOSE;
      car.shellPose(part);
      stage.show([]);
      const loose = port.draw(stage.scene, camera);
      const isDark = (rgba, i) => Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) < DARK;
      let count = 0;
      for (let i = 0; i < loose.length; i += 4) if (isDark(loose, i) && !isDark(shut, i)) count++;
      dark[name] = count * CM2_PER_PIXEL;
    }
    for (const [name, most] of Object.entries(MAX_DARK_CM2)) {
      expect(dark[name], `control: cm² of ${name}'s opened shut line`).toBeGreaterThan(MIN_DARK_CM2);
      expect(dark[name], `cm² turned dark beside ${name}`).toBeLessThanOrEqual(most);
    }
  });
});
