import { voiceGain } from "./voice-range.ts";

/** Seconds a listener's gain takes to settle on a speaker's new distance (an exponential time constant), so a moving car never clicks. */
const GAIN_SMOOTHING_S = 0.05;

/** One speaker as a listener hears him: his voice comes in at `gain`, which follows his distance. Of a player's microphone or of the city's people, in whatever context its caller has. */
export class HeardVoice {
  /** Connect the voice to it, and it to where it is to be heard. */
  readonly gain: GainNode;
  private readonly context: AudioContext;

  constructor(context: AudioContext) {
    this.context = context;
    this.gain = context.createGain();
    this.gain.gain.value = 0;
  }

  /** The speaker is `distance` metres away and has `volume` of the listener's own choosing. */
  follow(volume: number, distance: number): void {
    this.gain.gain.setTargetAtTime(volume * voiceGain(distance), this.context.currentTime, GAIN_SMOOTHING_S);
  }
}
