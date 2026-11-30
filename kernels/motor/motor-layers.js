
// Voice layers on top of the kernel's three channels: induction whine, off-load pops, the gear-shift thump and a peak limiter.
// What the kernel models itself (load, the firing, the block's thump, the parts that break) is not here. Plain classes; process() allocates nothing.

// The context's rate, read once: a global lookup per sample is slow in a worklet.
const SR = sampleRate;
// Lexical bindings, not global lookups: the per-sample code calls these millions of times a second.
const m_sin = Math.sin, m_sqrt = Math.sqrt, m_cos = Math.cos, m_exp = Math.exp, m_floor = Math.floor, m_max = Math.max, m_min = Math.min;
const TWO_PI = Math.PI * 2;
// The kernel's channels swing about this far; the limiter treats it as full scale.
const LIMIT_REF = 2;
// An envelope under this is silence: it is zeroed (no subnormals) and its oscillator is not run.
const SILENT = 1e-6;
const POP_TAU_S = 0.014;
const POP_RESONANCE = 0.92;
// A lift needs the load to have been above ARM and then fall under FIRE.
const LIFT_ARM = 0.7;
const LIFT_FIRE = 0.45;
const LIFT_WINDOW_S = 1;
const OVERRUN_LOAD = 0.25;
const OVERRUN_REVS = 0.3;
const BLOWOFF_TAU_S = 0.28;
const BLOWOFF_FLUTTER_HZ = 17;
const CLICK_TAU_S = 0.008;
const SHIFT_DROP = 0.6;
const SHIFT_BELOW_S = 0.02;

const softClip = (x) => {
   if (x > 3) return 1;
   if (x < -3) return -1;
   let x2 = x*x;
   return x*(27+x2)/(27+9*x2);
};

const decayPerSample = (seconds) => {
   return m_exp (-1/(m_max (seconds, 1e-4)*SR));
};

const clamp01 = (x) => {
   return x < 0 ? 0 : x > 1 ? 1 : x;
};

class Noise {
   constructor (seed) {
      this.state = seed | 0 || 1;
   }

   // xorshift32 kept in int32 (an unsigned state would be a heap number per call).
   next () {
      let s = this.state;
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      this.state = s;
      return s*4.656612873077393e-10;
   }
}

// The class tuning as a plain object of fixed shape: a message's own object has dozens of properties and reads slowly.
class Tuning {
   constructor (d) {
      this.idleRpm = d.idleRpm;
      this.redlineRpm = d.redlineRpm;
      this.whineHz = d.whineHz;
      this.whineSpan = d.whineSpan;
      this.whineCrank = d.whineCrank;
      this.whineGain = d.whineGain;
      this.boostRiseS = d.boostRiseS;
      this.boostFallS = d.boostFallS;
      this.blowoffGain = d.blowoffGain;
      this.burbleRate = d.burbleRate;
      this.popGain = d.popGain;
      this.popHz = d.popHz;
      this.liftPops = d.liftPops;
      this.shiftHz = d.shiftHz;
      this.shiftTauS = d.shiftTauS;
      this.shiftGain = d.shiftGain;
      this.clickGain = d.clickGain;
   }
}

// A peak limiter: linear for the kernel's usual swing, a soft knee toward `LIMIT_REF` above it.
const limit = (x) => {
   return LIMIT_REF*softClip (x/LIMIT_REF);
};

// A two-pole resonance: noise in, a ringing band out.
class Resonator {
   constructor () {
      this.y1 = 0;
      this.y2 = 0;
   }

   configure (hz, radius) {
      this.a1 = -2*radius*m_cos (TWO_PI*hz/SR);
      this.a2 = radius*radius;
      this.gain = 1 - radius;
   }

   run (x) {
      let y = this.gain*x - this.a1*this.y1 - this.a2*this.y2;
      this.y2 = this.y1;
      this.y1 = y;
      return y;
   }
}

// Turbo or supercharger: a whine that follows boost (load times revs, with lag), and a blow-off hiss when the pedal lifts.
class Induction {
   constructor () {
      this.boost = 0;
      this.whinePhase = 0;
      this.flutter = 0;
      this.blowoff = 0;
      this.previous = 0;
   }

   configure (c) {
      this.c = c;
      this.rise = 1 - decayPerSample (c.boostRiseS);
      this.fall = 1 - decayPerSample (c.boostFallS);
      this.blowoffDecay = decayPerSample (BLOWOFF_TAU_S);
   }

   lift () {
      if (this.boost > 0.35) this.blowoff = this.boost;
   }

   tick (rpm, revs, load, hiss) {
      let target = load*(0.25 + 0.75*revs);
      this.boost += (target - this.boost)*(target > this.boost ? this.rise : this.fall);
      if (this.boost < SILENT) this.boost = 0;
      return this.whine (rpm) + this.burst (hiss);
   }

   whine (rpm) {
      let c = this.c;
      if (c.whineGain <= 0 || this.boost === 0) return 0;
      let hz = c.whineHz + c.whineSpan*this.boost + c.whineCrank*rpm/60;
      this.whinePhase += m_min (hz, SR*0.45)/SR;
      if (this.whinePhase >= 1) this.whinePhase -= 1;
      let tone = m_sin (TWO_PI*this.whinePhase) + 0.25*m_sin (2*TWO_PI*this.whinePhase);
      return c.whineGain*this.boost*m_sqrt (this.boost)*tone;
   }

   burst (hiss) {
      this.blowoff *= this.blowoffDecay;
      if (this.blowoff < SILENT) {
         this.blowoff = 0;
         return 0;
      }
      this.flutter += BLOWOFF_FLUTTER_HZ/SR;
      if (this.flutter >= 1) this.flutter -= 1;
      let burst = (hiss - this.previous)*this.blowoff*this.c.blowoffGain*(0.6 + 0.4*m_sin (TWO_PI*this.flutter));
      this.previous = hiss;
      return burst;
   }
}

// Overrun: pops and burbles in the exhaust while the engine is driven by the wheels, more of them in the second after a lift.
class OffLoad {
   constructor () {
      this.env = 0;
      this.phase = 0;
      this.ring = new Resonator ();
      this.followUps = 0;
      this.wait = 0;
      this.hz = 0;
   }

   configure (c) {
      this.c = c;
      this.decay = decayPerSample (POP_TAU_S);
      this.ring.configure (c.popHz, POP_RESONANCE);
   }

   pop (random) {
      this.env = this.c.popGain*(0.5 + 0.5*random);
      this.hz = this.c.popHz*(0.7 + 0.6*random);
      this.phase = 0;
      if (random > 0.4 && this.followUps < 3) {
         this.followUps++;
         this.wait = (0.04 + 0.06*random)*SR;
      }
   }

   spawn (overrun, lift, random) {
      if (overrun <= 0) {
         this.followUps = 0;
         return;
      }
      if (this.followUps > 0 && --this.wait <= 0) return this.pop (0.5 + 0.5*random);
      let rate = this.c.burbleRate*overrun*(1 + this.c.liftPops*lift);
      if (random*0.5 + 0.5 < rate/SR) this.pop (random*0.5 + 0.5);
   }

   tick (overrun, lift, noise, random) {
      this.spawn (overrun, lift, random);
      this.env *= this.decay;
      if (this.env < SILENT) {
         this.env = 0;
         return 0;
      }
      let y = 3*this.ring.run (noise);
      this.phase += this.hz*(0.6 + 0.4*this.env/m_max (this.c.popGain, 1e-6))/SR;
      if (this.phase >= 1) this.phase -= 1;
      return this.env*(y + 0.8*m_sin (TWO_PI*this.phase));
   }
}

// The gearbox: a low thump dropping in pitch and a short click, struck by the shift trigger.
class ShiftThump {
   constructor () {
      this.env = 0;
      this.pitch = 0;
      this.phase = 0;
      this.click = 0;
      this.armed = true;
   }

   configure (c) {
      this.c = c;
      this.decay = decayPerSample (c.shiftTauS);
      this.pitchDecay = decayPerSample (c.shiftTauS*0.4);
      this.clickDecay = decayPerSample (CLICK_TAU_S);
   }

   trigger (value) {
      let edge = value > SHIFT_BELOW_S;
      if (edge && this.armed) {
         this.env = value*this.c.shiftGain;
         this.click = value*this.c.clickGain;
         this.pitch = 1;
         this.phase = 0;
      }
      this.armed = !edge;
   }

   tick (noise) {
      this.env *= this.decay;
      this.click *= this.clickDecay;
      if (this.env < SILENT && this.click < SILENT) {
         this.env = 0;
         this.click = 0;
         return 0;
      }
      this.pitch *= this.pitchDecay;
      this.phase += this.c.shiftHz*(1 + SHIFT_DROP*this.pitch)/SR;
      if (this.phase >= 1) this.phase -= 1;
      return this.env*m_sin (TWO_PI*this.phase) + this.click*noise;
   }
}

// The pedal's lift-off: armed by a hard push, fired by the fall, held as a window the pops lean on.
class LiftDetector {
   constructor () {
      this.armed = false;
      this.window = 0;
   }

   update (load, seconds) {
      this.window = m_max (0, this.window - seconds/LIFT_WINDOW_S);
      if (load > LIFT_ARM) this.armed = true;
      if (!this.armed || load >= LIFT_FIRE) return false;
      this.armed = false;
      this.window = 1;
      return true;
   }
}

class VoiceLayers {
   constructor () {
      this.c = null;
      this.noise = new Noise (0x9e3779b9);
      this.induction = new Induction ();
      this.offLoad = new OffLoad ();
      this.shift = new ShiftThump ();
      this.liftDetector = new LiftDetector ();
      this.overrun = this.load = this.revs = 0;
   }

   configure (d) {
      let c = new Tuning (d);
      this.c = c;
      this.induction.configure (c);
      this.offLoad.configure (c);
      this.shift.configure (c);
   }

   // The pedal's load and the revs moves slowly against 128 samples: worked out once a block.
   prepare (load, revs) {
      this.load = load;
      this.revs = revs;
      this.overrun = clamp01 ((OVERRUN_LOAD - load)/OVERRUN_LOAD)*clamp01 ((revs - OVERRUN_REVS)/OVERRUN_REVS);
   }

   // One block: `rpm` and `throttle` are the a-rate params (the load, 0..1), `shiftValue` the k-rate shift trigger.
   process (intake, block, outlet, rpm, throttle, shiftValue) {
      let c = this.c;
      if (c === null) return;
      this.shift.trigger (shiftValue);
      let load = clamp01 (throttle[throttle.length - 1]);
      if (this.liftDetector.update (load, intake.length/SR)) this.induction.lift ();
      let last = rpm[rpm.length - 1];
      this.prepare (load, clamp01 ((last - c.idleRpm)/(c.redlineRpm - c.idleRpm)));
      let moving = rpm.length > 1;
      for (let i = 0; i < intake.length; i++) this.sample (intake, block, outlet, i, moving ? rpm[i] : last);
   }

   sample (intake, block, outlet, i, rpm) {
      let white = this.noise.next ();
      let grit = this.noise.next ();
      intake[i] = limit (intake[i] + this.induction.tick (rpm, this.revs, this.load, grit));
      // The gearbox thump is added after the limiter: through it, a thump as big as the block tilt needs would be clipped.
      block[i] = limit (block[i]) + this.shift.tick (white);
      outlet[i] = limit (outlet[i] + this.offLoad.tick (this.overrun, this.liftDetector.window, grit, this.noise.next ()));
   }
}
