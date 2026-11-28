> Question: What are the practical performance limits and costs of the Web Audio API in Chrome, Firefox and Safari on desktop and on phones for a game: how many sources, filters, convolvers and AudioWorklet processors can run at once, what each costs, and what causes glitches? Cite browser documentation, specifications or measurements.

There is **no browser-standard maximum** for the number of Web Audio sources, filters, convolvers, or `AudioWorkletNode`s. The practical limit is whether the graph completes each render quantum before its deadline. Treat published node counts as **measurements for a particular device, browser version, sample rate, channel layout, and graph**, not portable guarantees.

## The hard real-time constraint

Web Audio normally renders in blocks of **128 sample frames**.[1][2] At common rates, that gives the audio thread approximately:

| Sample rate | Time per render quantum |
|---|---:|
| 44.1 kHz | 2.90 ms |
| 48 kHz | 2.67 ms |
| 96 kHz | 1.33 ms |

Chrome’s AudioWorklet documentation describes this as roughly a **3 ms budget at 44.1 kHz**; overrunning it can cause later callbacks to miss their deadlines and produce glitches.[5] The specification requires `AudioWorkletProcessor.process()` to run for each render quantum, but does not specify a CPU quota or node-count limit.[2][5]

A useful capacity model is:

\[
\text{usable audio CPU} \approx \frac{\text{time available per quantum}}{\text{time required by the graph}}
\]

Leave substantial headroom—commonly at least 30–50%—because garbage collection, OS scheduling, thermal throttling, competing browser tabs, device power states, and bursts from FFT or convolution processing can consume the margin.

## Approximate cost of common nodes

The following rankings are more reliable than any universal “maximum count.”

| Component | Relative cost | Practical implications |
|---|---:|---|
| `GainNode`, `StereoPannerNode`, simple mixing | Very low | Hundreds or thousands may be possible on desktop; mobile limits arrive sooner through mixing, channel conversion, and graph-management overhead. |
| `BiquadFilterNode` | Low | The implementation notes describe approximately five multiplications and four additions per sample, with only a few state values in memory.[4] Static filters are cheap; many channels, rapidly automated parameters, and high sample rates multiply cost. |
| `DynamicsCompressorNode` | Medium to high | More state and envelope/look-ahead work than a biquad; benchmark it rather than treating it like a simple filter. |
| `DelayNode` | Low to medium | Cost depends on channel count, interpolation, feedback, and delay-buffer size. |
| `AnalyserNode` | Medium and bursty | FFT work can produce periodic CPU spikes, especially with large FFT sizes.[4] |
| `ConvolverNode` | High to very high | Cost increases with impulse-response length, number of channels, sample rate, and simultaneous instances. Implementations commonly use multiple FFTs per block and may offload work, but bursts can still occur.[4] |
| `AudioWorkletProcessor` | Entirely workload-dependent | A gain processor may be cheap; an FFT, physical model, granular synthesizer, or allocation-heavy JavaScript processor may consume most of the quantum. Each processor is called once per render quantum, normally with 128-frame buffers.[5][7] |

For a game, **voice count is usually limited by total DSP work**, not by the number of `AudioBufferSourceNode` objects. A short one-shot source that feeds a shared mixer is much cheaper than a source with its own filter, panner, envelope, analyser, and effect chain.

## Browser and device expectations

### Desktop Chrome, Firefox, and Safari

Modern desktop CPUs generally support substantially larger graphs than phones, but there is no defensible cross-browser number such as “Chrome supports 500 sources.” Chrome, Firefox, and Safari differ in:

- DSP implementation and SIMD usage
- graph scheduling and node-connection overhead
- whether expensive FFT/convolution work is offloaded
- JavaScript and AudioWorklet performance
- audio-device sample rate and channel configuration
- behavior under background load and power-saving modes

Firefox’s Web Audio performance material, for example, uses offline-render benchmarks to compare graph types and reports that convolution reverberation is a particularly difficult case; graph construction with many nodes is also singled out as a performance-sensitive workload.[10] These results are useful for relative comparison, but they are not a runtime guarantee for every Firefox machine.

### Phones

Phones have a much smaller and less stable margin:

- ARM CPU performance varies enormously between low-end, mid-range, and flagship devices.
- Thermal throttling can reduce capacity during extended play.
- A phone may change power state or interrupt the audio thread with system activity.
- Safari on iOS, Chrome on Android, and embedded WebViews may have different audio back ends and implementation behavior.
- High sample rates and stereo or multichannel processing increase work proportionally.

AudioWorklet is broadly available in current desktop and mobile browsers; compatibility data lists Chrome/Chrome Android from version 66, Firefox from 76, and Safari/iOS from 14.1/14.5.[6] Availability, however, does not imply equal performance.

## What can be estimated safely?

For planning rather than certification:

- **Simple sources and gain/pan/envelope processing:** often hundreds of simultaneous voices on a modern desktop; considerably fewer on low-end phones.
- **One or two biquad filters per voice:** commonly viable at dozens to hundreds of voices depending on device and channel count.
- **Per-voice convolution:** generally a poor design for a game. Use one or a few shared reverbs, send voices to them, and reuse impulse responses.
- **AudioWorklet processors:** count them by CPU work, not instances. A single expensive processor can glitch, while many trivial processors may be fine.
- **Large convolution reverbs:** use sparingly, preferably as shared buses; short impulse responses or algorithmic reverb are safer on phones.
- **Many graph nodes:** avoid creating and destroying nodes during gameplay. Pool voices, disconnect or recycle them, and keep the steady-state graph small.

These ranges are deliberately broad because published browser documentation specifies behavior and timing, not hardware-specific capacity. A game should measure the actual target matrix.

## What causes glitches?

The dominant causes are:

- Audio processing taking longer than one render quantum.
- Expensive `AudioWorklet` JavaScript, especially allocations, large loops, FFTs, and garbage collection.
- Long or numerous convolvers causing FFT bursts.
- Too many channels or implicit channel conversions.
- Large analyser FFTs or several analysers updating simultaneously.
- Main-thread work indirectly competing for CPU: rendering, physics, asset decoding, layout, and scripting.
- Creating, connecting, or destroying many nodes during play.
- Mobile thermal throttling or power-saving transitions.
- Suspending or resuming contexts and changing device/sample-rate configurations.
- Blocking operations, locks, synchronous I/O, or waiting for promises from audio-processing code.

Do not allocate arrays, create nodes, perform logging, or make unpredictable control-flow-heavy work inside `process()`. AudioWorklet runs user code on the audio rendering thread alongside built-in nodes, which is why it avoids the extra buffering latency of older script-based approaches—but also why overruns directly threaten continuity.[5][7]

## A practical measurement method

Test each target browser and device with the actual game graph:

1. Run at the production sample rate and channel layout.
2. Measure sustained playback, not only a short burst.
3. Increase simultaneous voices until glitches begin.
4. Test separately with filters, shared reverb, per-voice reverb, analysers, and AudioWorklet effects.
5. Repeat while stressing rendering, physics, asset streaming, and garbage collection.
6. Keep the shipping limit below the first failure point, with a safety margin.
7. Monitor `AudioContext` state and expose a voice-stealing or quality-reduction fallback.

The most robust architecture is **voice pooling plus a shared effects bus**: cheap per-voice gain/filter/envelope processing, few global convolvers, bounded channel counts, and AudioWorklet code designed to finish well inside the 128-frame deadline. The Web Audio specification defines the processing quantum and node behavior, while implementation measurements show that biquads are cheap and convolution is expensive; neither source provides a universal per-browser node limit.[1][2][4]

[1] Web Audio API (https://www.w3.org/TR/webaudio-1.0/)
[2] Web Audio API (https://www.w3.org/TR/2021/REC-webaudio-20210617/)
[3] Web Audio API 1.1 (https://www.w3.org/TR/webaudio-1.1/)
[4] Web Audio API performance and debugging notes (http://padenot.github.io/web-audio-perf/)
[5] Audio worklet design pattern | Blog - Chrome for Developers (https://developer.chrome.com/blog/audio-worklet-design-pattern)
[6] AudioWorkletGlobalScope - Web APIs | MDN (https://www-igm.univ-mlv.fr/~forax/MDN/developer.mozilla.org/en-US/docs/Web/API/AudioWorkletGlobalScope.html)
[7] Audio Worklet is now available by default | Blog - Chrome for Developers (https://developer.chrome.com/blog/audio-worklet)
[8] Web Audio API – Tips for Performance (https://blog.mi.hdm-stuttgart.de/index.php/2021/02/24/web-audio-api-tips-for-performance/)
[9] WebAudio: Configurable render quantum (https://cr-status.appspot.com/feature/5078190552907776)
[10] The Web Audio API as a Standardized Interface Beyond ... (https://hal.science/hal-04352384/document)
