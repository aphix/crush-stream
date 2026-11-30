/** A listener's place and facing, and what it hears of a source: the pan and distance gain the browser's equal-power PannerNode (inverse distance model) would apply, for a mono voice that is cheaper to pan with a StereoPannerNode and a GainNode. */
export class Ear {
  /** What `hear` last worked out: the pan (-1 left to 1 right) and the distance gain (0 to 1). */
  pan = 0;
  gain = 1;
  private x = 0;
  private y = 0;
  private z = 0;
  private rightX = 1;
  private rightY = 0;
  private rightZ = 0;
  private upX = 0;
  private upY = 1;
  private upZ = 0;
  private frontX = 0;
  private frontY = 0;
  private frontZ = -1;

  /** Takes the place and facing of an object whose world matrix is `e` (a camera: unit scale, looking down its own -z, its own +y up). */
  set(e: ArrayLike<number>): void {
    this.x = e[12]!;
    this.y = e[13]!;
    this.z = e[14]!;
    const upLength = Math.sqrt(e[4]! * e[4]! + e[5]! * e[5]! + e[6]! * e[6]!);
    this.upX = e[4]! / upLength;
    this.upY = e[5]! / upLength;
    this.upZ = e[6]! / upLength;
    // right = forward x up, with forward = -z: that is the matrix's own +x axis.
    const rightLength = Math.sqrt(e[0]! * e[0]! + e[1]! * e[1]! + e[2]! * e[2]!);
    this.rightX = e[0]! / rightLength;
    this.rightY = e[1]! / rightLength;
    this.rightZ = e[2]! / rightLength;
    const frontLength = Math.sqrt(e[8]! * e[8]! + e[9]! * e[9]! + e[10]! * e[10]!);
    this.frontX = -e[8]! / frontLength;
    this.frontY = -e[9]! / frontLength;
    this.frontZ = -e[10]! / frontLength;
  }

  /** What a source at (x, y, z) sounds like from here: `pan` and `gain` (`refDistance` full level, `rolloff` the inverse model's factor). A source on the listener, or straight above or below it, pans to the middle. */
  hear(x: number, y: number, z: number, refDistance: number, rolloff: number): void {
    const dx = x - this.x;
    const dy = y - this.y;
    const dz = z - this.z;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    this.gain = refDistance / (refDistance + rolloff * (Math.max(distance, refDistance) - refDistance));
    const across = dx * this.rightX + dy * this.rightY + dz * this.rightZ;
    const along = Math.abs(dx * this.frontX + dy * this.frontY + dz * this.frontZ);
    // The azimuth in the listener's own level plane (its height is dropped, as the equal-power panner does), folded so a source behind pans as the same one in front.
    this.pan = across === 0 && along === 0 ? 0 : Math.atan2(across, along) / (Math.PI / 2);
  }
}
