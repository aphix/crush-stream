import { beforeEach, describe, expect, it } from "vitest";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { standInDevice } from "./gpu-device.test-util.ts";
import { followDevice, GpuTrail, gpuTrails, noAdapter } from "./gpu-trail.ts";

stubBrowser();

const stored = new Map<string, string>();
let writes = 0;
beforeEach(() => {
  stored.clear();
  writes = 0;
  const kept = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes++;
      stored.set(key, value);
    },
  };
  Object.assign(globalThis, { localStorage: kept });
});

const draw = (trail: GpuTrail, seconds: number): void => {
  for (let frame = 0; frame < seconds * FRAME_HZ; frame++) trail.frame(1 / FRAME_HZ, "ultra");
};

describe("given a run of WebGPU in a tab that the system kills without a word", () => {
  it("when the next page reads what was kept, then it knows the adapter, how far the compile and the drawing came, the tier, and the memory and pipelines the run had", () => {
    const trail = new GpuTrail("apple metal-3");
    const device = standInDevice();
    followDevice(device, trail);
    device.createTexture({ size: { width: 4096, height: 4096 }, format: "rgba16float" });
    device.createTexture({ size: { width: 2048, height: 2048 }, format: "astc-4x4-unorm" }).destroy();
    device.createBuffer({ size: 64 * 1024 * 1024 });
    device.createRenderPipeline();
    trail.compiled(212, 212);
    draw(trail, 4.5);
    const [line] = gpuTrails();
    expect(line).toContain("apple metal-3: drew 4 s at ultra, compiled 212 of 212; 128+64 MB (most 192); 1 pipelines");
  });

  it("when the pages after it get no adapter, then its line stays and says so once", () => {
    draw(new GpuTrail("apple"), 3);
    noAdapter();
    noAdapter();
    const lines = gpuTrails();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/drew 2 s at ultra.*pipelines; then no adapter$/);
  });

  it("when it drew for half a minute, then that cost at most ten writes to storage", () => {
    const trail = new GpuTrail("apple");
    writes = 0;
    draw(trail, 30);
    expect(writes).toBeGreaterThan(3);
    expect(writes).toBeLessThanOrEqual(10);
  });
});

describe("given a run whose device the browser takes away", () => {
  it("when the page lets it go and starts another, then the loss is the first one's last word, and both runs are known, the newest first", () => {
    const first = new GpuTrail("apple");
    first.error("Buffer size\nis too large");
    first.error("another");
    first.lost({ reason: "destroyed", message: "" });
    first.freed();
    new GpuTrail("apple again");
    const [now, before] = gpuTrails();
    expect(now).toContain("apple again: asked for a device");
    expect(before).toMatch(/lost \(destroyed\); error: Buffer size is too large$/);
  });

  it("when the browser's words are long, then no line is longer than a submission's setting may be", () => {
    const trail = new GpuTrail("a".repeat(300));
    trail.error("b".repeat(300));
    trail.lost({ reason: "unknown", message: "c".repeat(300) });
    noAdapter();
    expect(gpuTrails()[0]!.length).toBeLessThanOrEqual(200);
    expect(gpuTrails()[0]).toMatch(/; then no adapter$/);
  });
});
