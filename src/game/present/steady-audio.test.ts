import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { SteadyAudioListener } from "./steady-audio.ts";

/** An AudioParam that records the jumps and ramps it was given, each as [value, time]. */
function param() {
  return {
    sets: [] as number[][],
    ramps: [] as number[][],
    setValueAtTime(to: number, at: number) {
      this.sets.push([to, at]);
    },
    linearRampToValueAtTime(to: number, at: number) {
      this.ramps.push([to, at]);
    },
  };
}

/** As much of an AudioContext as `THREE.AudioListener` builds on and writes. */
function fakeContext() {
  const node = { connect: () => node };
  const listener = { positionX: param(), positionY: param(), positionZ: param(), forwardX: param(), forwardY: param(), forwardZ: param(), upX: param(), upY: param(), upZ: param() };
  return { currentTime: 2.5, destination: node, createGain: () => ({ ...node, gain: { setTargetAtTime() {} } }), listener };
}

describe("given the listener on a camera at (3, 4, 5) turned a quarter turn left", () => {
  it("when its matrix is updated at a stale clock after a 16 ms frame, then its position and facing are jumps at the clock and no ramp is written", () => {
    const context = fakeContext();
    THREE.AudioContext.setContext(context as never);
    const listener = new SteadyAudioListener();
    listener.position.set(3, 4, 5);
    listener.rotation.y = Math.PI / 2;
    listener.updateMatrixWorld(true);
    const { positionX, positionY, positionZ, forwardX, forwardZ, upY } = context.listener;
    for (const written of Object.values(context.listener)) expect(written.ramps, "ramps").toHaveLength(0);
    expect(firstMismatch([positionX.sets[0]![0]!, positionX.sets[0]![1]!, positionY.sets[0]![0]!, positionZ.sets[0]![0]!], [3, 2.5, 4, 5]), "position, at the clock").toBeUndefined();
    expect(forwardX.sets[0]![0], "forward x: a quarter turn left of -z is -x").toBeCloseTo(-1, 9);
    expect(forwardZ.sets[0]![0], "forward z").toBeCloseTo(0, 9);
    expect(upY.sets[0]![0], "up").toBe(1);
  });

  it("when the browser's listener has no position params (Firefox), then it is placed and turned through setPosition and setOrientation and nothing throws", () => {
    const placed: number[] = [];
    const turned: number[] = [];
    const node = { connect: () => node };
    const listener = { setPosition: (x: number, y: number, z: number) => void placed.push(x, y, z), setOrientation: (...v: number[]) => void turned.push(...v) };
    THREE.AudioContext.setContext({ currentTime: 2.5, destination: node, createGain: () => ({ ...node, gain: { setTargetAtTime() {} } }), listener } as never);
    const steady = new SteadyAudioListener();
    steady.position.set(3, 4, 5);
    steady.rotation.y = Math.PI / 2;
    steady.updateMatrixWorld(true);
    expect(firstMismatch(placed, [3, 4, 5]), "position").toBeUndefined();
    expect(turned[0], "forward x").toBeCloseTo(-1, 9);
    expect(turned[4], "up y").toBe(1);
  });
});
