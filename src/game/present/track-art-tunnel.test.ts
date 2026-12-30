import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { course } from "../world/race-world.test-util.ts";
import { WorldStage } from "./engine-world.ts";
import { TrackArt } from "./track-art.ts";

describe("given the stunt course as drawn, its road running through a tunnel", () => {
  // mutation: sed -i 's/const wetShare = layer.isIndoors ? 0 : 1;/const wetShare = 1;/' src/game/present/track-art.ts
  // mutation: sed -i 's/deck : p.tunnel\[k\] ? tunnel : m, rs, sa,/deck : m, rs, sa,/' src/game/present/track-ground.ts
  it("when its ground is looked over, then the tunnel's road, shoulders and lines are meshes that no rain or snow falls on, and nothing outside it is one of them", () => {
    stubBrowser();
    const stunt = course("stunt");
    const { path } = stunt;
    const art = new TrackArt(stunt, [], new WorldStage(new THREE.Scene()), []);
    const dry: THREE.Mesh[] = [];
    art.group.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.userData.wetShare === 0) dry.push(o);
    });
    expect(dry.length, "the road, its shoulders and its lines").toBe(3);
    for (const mesh of dry) {
      const at = mesh.geometry.getAttribute("position");
      let widest = 0;
      for (let corner = 0; corner < at.count; corner++) {
        let nearest = 0;
        for (let k = 1; k < path.count; k++) if (Math.hypot(path.x[k]! - at.getX(corner), path.z[k]! - at.getZ(corner)) < Math.hypot(path.x[nearest]! - at.getX(corner), path.z[nearest]! - at.getZ(corner))) nearest = k;
        widest = Math.max(widest, Math.hypot(path.x[nearest]! - at.getX(corner), path.z[nearest]! - at.getZ(corner)));
        const isInside = [-3, 0, 3].some((by) => path.tunnel[(nearest + by + path.count) % path.count] === 1);
        expect(isInside, `a corner at (${at.getX(corner).toFixed(1)}, ${at.getZ(corner).toFixed(1)}) is in the tunnel`).toBe(true);
      }
      expect(widest, "it reaches the road's edge (m off its middle)").toBeGreaterThan(5);
    }
    art.dispose();
  });
});
