import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { NodeFrame } from "three/webgpu";
import { BOOST_ZOOM_CAP } from "./boost-zoom.ts";
import { PostDrive } from "./gpu-frame.ts";
import { shutterShare } from "./shutter.ts";

type Shot = { pace: number; fps: number; radial?: number };

/** A shot whose camera stands `x` m along the road, `turned` degrees off it, in each frame, with the picture's pace at `pace` m/s, `fps` frames a second: the length its smear has in each, as a share of that frame's motion. */
function smearsAt(frames: readonly { x: number; turned?: number }[], { pace, fps, radial = 0 }: Shot): number[] {
  const camera = new THREE.PerspectiveCamera();
  const drive = new PostDrive();
  drive.frameSeconds = 1 / fps;
  drive.pace = pace;
  drive.radial = radial;
  const share = shutterShare(camera, drive);
  const frame = new NodeFrame();
  return frames.map(({ x, turned = 0 }) => {
    camera.position.x = x;
    camera.rotation.y = THREE.MathUtils.degToRad(turned);
    camera.updateMatrixWorld();
    share.update(frame);
    return share.value;
  });
}

/** The smears of three frames of a shot whose camera travels at `metresAFrame`. */
const smearsOf = ({ metresAFrame, ...shot }: Shot & { metresAFrame: number }): number[] => smearsAt([0, 1, 2].map((drawn) => ({ x: drawn * metresAFrame })), shot);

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

describe("given a view from a car at 30 m/s, 60 frames a second", () => {
  const testCases = [
    { it: "goes from the hood back to the driver's eye, 1.4 m, in one frame, then that frame alone is not smeared", frames: [{ x: 0 }, { x: 0.5 }, { x: 1 }, { x: 0.1 }, { x: 0.6 }], expected: "false,true,true,false,true" },
    { it: "goes from the eye forward to the hood, then that frame alone is not smeared", frames: [{ x: 0 }, { x: 0.5 }, { x: 1 }, { x: 2.9 }, { x: 3.4 }], expected: "false,true,true,false,true" },
    { it: "looks back over the boot from the same spot, then that frame alone is not smeared", frames: [{ x: 0 }, { x: 0.5 }, { x: 1, turned: 180 }, { x: 1.5, turned: 180 }], expected: "false,true,false,true" },
    { it: "swings round by 10 degrees a frame, then every frame with one before it is smeared", frames: [{ x: 0 }, { x: 0.5, turned: 10 }, { x: 1, turned: 20 }, { x: 1.5, turned: 30 }], expected: "false,true,true,true" },
  ];
  for (const testCase of testCases) {
    it(`when it ${testCase.it}`, () => {
      const smears = smearsAt(testCase.frames, { pace: 30, fps: 60 });
      expect(smears.map((share) => share > 0).join()).toBe(testCase.expected);
    });
  }
});

describe("given a car that stands or rolls out of a space", () => {
  for (const pace of [0, 6]) {
    it(`when it goes ${pace} m/s and the camera turns round it, then nothing is smeared`, () => {
      expect(smearsOf({ pace, fps: 60, metresAFrame: 0.1 }).join()).toBe("0,0,0");
    });
  }
});
