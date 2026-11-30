
/*
 * Copyright (c) 2021-2022 Antonio-R1
 * License: https://github.com/Antonio-R1/engine-sound-generator/blob/main/LICENSE | MIT
 * Modified for crash-deformer-test: the model is the Rust port in kernels/engine, the voice layers follow it.
 */

// Where the kernel's shared block keeps each array (f32 indexes); kernels/engine/src/lib.rs has the same table and the kernel reports its length.
const KERNEL_IO = { rpm: 0, load: 128, intake: 256, block: 384, outlet: 512, cfg: 640, parts: 704, length: 720 };
const QUANTUM = 128;
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// The worklet scope has no atob.
const decodeBase64 = (text) => {
   let bytes = new Uint8Array (Math.floor (text.length*3/4));
   let bits = 0, held = 0, at = 0;
   for (let i = 0; i < text.length; i++) {
      let digit = BASE64.indexOf (text[i]);
      if (digit < 0) continue;
      held = (held << 6) | digit;
      bits += 6;
      if (bits >= 8) {
         bits -= 8;
         bytes[at++] = (held >> bits) & 255;
      }
   }
   return bytes.subarray (0, at);
};

const EngineKernel = { exports: null, ready: null };

const loadKernel = async () => {
   try {
      let { instance } = await WebAssembly.instantiate (decodeBase64 (ENGINE_KERNEL_B64), {});
      if (instance.exports.engine_shared_len () !== KERNEL_IO.length) throw new Error ("the kernel's shared block is not the processor's");
      EngineKernel.exports = instance.exports;
   } catch (reason) {
      console.error ("engine kernel: no voices", reason);
   }
};
EngineKernel.ready = loadKernel ();

const silence = (a, b, c) => {
   a.fill (0);
   b.fill (0);
   c.fill (0);
   return true;
};

const copyIn = (shared, base, param, from, count) => {
   if (param.length === 1) return shared.fill (param[0], base, base + count);
   for (let i = 0; i < count; i++) shared[base + i] = param[from + i];
};

const copyOut = (shared, base, channel, from, count) => {
   for (let i = 0; i < count; i++) channel[from + i] = shared[base + i];
};

let voicesBuilt = 0;

class EngineSoundGenerator extends AudioWorkletProcessor {

   constructor (options) {
      super ();
      this.tone = options.processorOptions;
      this.parts = null;
      this.engine = 0;
      this.shared = null;
      this.layers = new VoiceLayers ();
      this.port.onmessage = (event) => this.receive (event.data);
   }

   // A message is a tone (the class's layout and layers) or the parts' state; a voice not built yet keeps the latest of each.
   receive (message) {
      if (message.cfg) this.tone = message;
      else this.parts = message.parts;
      if (this.engine === 0) return;
      if (message.cfg) this.applyTone ();
      else this.applyParts ();
   }

   view () {
      let memory = EngineKernel.exports.memory.buffer;
      if (this.shared === null || this.shared.buffer !== memory) this.shared = new Float32Array (memory, this.engine, KERNEL_IO.length);
      return this.shared;
   }

   construct () {
      // A tone that names a seed gets repeatable noise (the tests subtract renders); a game voice takes the next one.
      this.engine = EngineKernel.exports.engine_create (sampleRate, this.tone.seed || 0x9e3779b9 + 7919*++voicesBuilt);
      this.applyTone ();
      this.applyParts ();
   }

   applyTone () {
      this.view ().set (this.tone.cfg, KERNEL_IO.cfg);
      EngineKernel.exports.engine_tune (this.engine);
      this.layers.configure (this.tone.dsp);
   }

   applyParts () {
      if (this.parts !== null) this.view ().set (this.parts, KERNEL_IO.parts);
   }

   static get parameterDescriptors () {
      // throttle is the engine load (0..1); shift is a k-rate trigger the shift thump fires on.
      return [
         { name: 'throttle', defaultValue: 0.0, minValue: 0.0, maxValue: 1.0, automationRate: 'a-rate' },
         { name: 'rpm', defaultValue: 0.0, minValue: 0.0, automationRate: 'a-rate' },
         { name: 'shift', defaultValue: 0.0, minValue: 0.0, maxValue: 1.0, automationRate: 'k-rate' }
      ];
   }

   render (rpm, load, intake, block, outlet) {
      let shared = this.view ();
      for (let from = 0; from < intake.length; from += QUANTUM) {
         let count = Math.min (QUANTUM, intake.length - from);
         copyIn (shared, KERNEL_IO.rpm, rpm, from, count);
         copyIn (shared, KERNEL_IO.load, load, from, count);
         EngineKernel.exports.engine_render (this.engine, count);
         copyOut (shared, KERNEL_IO.intake, intake, from, count);
         copyOut (shared, KERNEL_IO.block, block, from, count);
         copyOut (shared, KERNEL_IO.outlet, outlet, from, count);
      }
   }

   process (inputList, outputList, parameters) {
      let intake = outputList[0][0];
      let block = outputList[1][0];
      let outlet = outputList[2][0];
      if (EngineKernel.exports === null) return silence (intake, block, outlet);
      if (this.engine === 0) this.construct ();
      let rpm = parameters["rpm"];
      if (rpm[0] < 1 && rpm[rpm.length-1] < 1) return silence (intake, block, outlet);
      let load = parameters["throttle"];
      this.render (rpm, load, intake, block, outlet);
      this.layers.process (intake, block, outlet, rpm, load, parameters["shift"][0]);
      return true;
   }

}

registerProcessor("engine-sound-processor", EngineSoundGenerator)
