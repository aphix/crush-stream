import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { NodeFrame } from "three/webgpu";
import { BOOST_ZOOM_CAP } from "./boost-zoom.ts";
import { PostDrive } from "./gpu-frame.ts";
import { shutterShare } from "./shutter.ts";

/** A shot whose camera travels at `metresAFrame` with the picture's pace at `pace` m/s, `fps` frames a second: the length its smear has in each of three frames, as a share of that frame's motion. */
function smearsOf({ pace, fps, metresAFrame, radial = 0 }: { pace: number; fps: number; metresAFrame: number; radial?: number }): number[] {
  const camera = new THREE.PerspectiveCamera();
  const drive = new PostDrive();
  drive.frameSeconds = 1 / fps;
  drive.pace = pace;
  drive.radial = radial;
  const share = shutterShare(camera, drive);
  const frame = new NodeFrame();
  return [0, 1, 2].map((drawn) => {
    camera.position.x = drawn * metresAFrame;
    camera.updateMatrixWorld();
    share.update(frame);
    return share.value;
  });
}

describe("given a chase shot at 30 m/s", () => {
  it("when it is drawn at 60 and at 240 frames a second, then the smear is as long in both: the same time of the world's motion", () => {
    for (const fps of [60, 240]) expect(smearsOf({ pace: 30, fps, metresAFrame: 30 / fps })[2]! / fps, `seconds smeared at ${fps}`).toBeCloseTo(new PostDrive().shutter, 6);
  });

  it("when the car boosts at full strength, then the smear is twice as long", () => {
    const shot = { pace: 30, fps: 60, metresAFrame: 0.5 };
    expect(smearsOf({ ...shot, radial: BOOST_ZOOM_CAP })[2]! / smearsOf(shot)[2]!).toBeCloseTo(2, 6);
  });

  it("when the camera is cut 40 m away in every frame, then none is smeared, and when it travels, all are but the first, which has none before it", () => {
    expect(smearsOf({ pace: 30, fps: 60, metresAFrame: 40 }).join(), "cut").toBe("0,0,0");
    expect(smearsOf({ pace: 30, fps: 60, metresAFrame: 0.5 }).map((share) => share > 0).join(), "smeared as it travels").toBe("false,true,true");
  });
});

describe("given a car that stands or rolls out of a space", () => {
  for (const pace of [0, 6]) {
    it(`when it goes ${pace} m/s and the camera turns round it, then nothing is smeared`, () => {
      expect(smearsOf({ pace, fps: 60, metresAFrame: 0.1 }).join()).toBe("0,0,0");
    });
  }
});
