import * as THREE from "three";

const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _up = new THREE.Vector3();

/** A jump at the clock, not three's ramp: the ramp's end time is stale and out of order from frame to frame, so a panner read its voice far off for single frames. */
function jump(param: AudioParam, value: number, now: number): void {
  param.setValueAtTime(value, now);
}

/** A positional voice whose place is written as jumps. Its panner is omnidirectional, so no orientation is written. A browser whose panner has no position params (Safari before 14.1) takes `setPosition`, as three does. */
export class SteadyPositionalAudio extends THREE.PositionalAudio {
  override updateMatrixWorld(force?: boolean): void {
    THREE.Object3D.prototype.updateMatrixWorld.call(this, force);
    this.matrixWorld.decompose(_position, _quaternion, _scale);
    const panner = this.panner;
    if (!panner.positionX) {
      panner.setPosition(_position.x, _position.y, _position.z);
      return;
    }
    const now = this.context.currentTime;
    jump(panner.positionX, _position.x, now);
    jump(panner.positionY, _position.y, now);
    jump(panner.positionZ, _position.z, now);
  }
}

/** The listener, its place and facing written as jumps. A browser whose listener has no params (Firefox) takes `setPosition` and `setOrientation`, as three does. */
export class SteadyAudioListener extends THREE.AudioListener {
  override updateMatrixWorld(force?: boolean): void {
    THREE.Object3D.prototype.updateMatrixWorld.call(this, force);
    this.matrixWorld.decompose(_position, _quaternion, _scale);
    // The initial forward and up directions must be orthogonal.
    _forward.set(0, 0, -1).applyQuaternion(_quaternion);
    _up.set(0, 1, 0).applyQuaternion(_quaternion);
    const listener = this.context.listener;
    if (!listener.positionX) {
      listener.setPosition(_position.x, _position.y, _position.z);
      listener.setOrientation(_forward.x, _forward.y, _forward.z, _up.x, _up.y, _up.z);
      return;
    }
    const now = this.context.currentTime;
    jump(listener.positionX, _position.x, now);
    jump(listener.positionY, _position.y, now);
    jump(listener.positionZ, _position.z, now);
    jump(listener.forwardX, _forward.x, now);
    jump(listener.forwardY, _forward.y, now);
    jump(listener.forwardZ, _forward.z, now);
    jump(listener.upX, _up.x, now);
    jump(listener.upY, _up.y, now);
    jump(listener.upZ, _up.z, now);
  }
}
