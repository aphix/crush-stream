# Playback devices and the tail of the audio chain

What the game's sound has to survive on the way to an ear: phone speakers, laptop speakers, consumer earbuds, professional in-ear monitors, studio headphones and nearfield monitors. It covers what each one reproduces, which band carries loudness and clarity on all of them, and how engineers make low bass heard on speakers that cannot play it. That last part is the owner's "rake the cone" trick: a tiny measured distortion of the bass, so its harmonics carry it. The answers came from 13 neutral questions put to a research model on 2026-11-30.

Each claim below names its source. **Checked** means the claim was read at that source on 2026-11-30. **Unchecked** means it comes from a secondary page, kept because it agrees with the checked sources. Two of the phone-speaker sources read like generated pages: future-dated, with unnamed "Phone A" test units. Their numbers are kept only where checked sources agree.

## What each device reproduces

| Device | Usable range | Where the low end goes | Notes |
|---|---|---|---|
| Phone speaker | ~300-500 Hz to 10-12 kHz | Falling from ~150-300 Hz; at -10 dB by 315-520 Hz on five recent phones; nothing below ~65-80 Hz | Loudest region 1-4 kHz. Stereo is weak: separation falls apart below ~500 Hz, and a listener in the middle hears it close to mono. (Unverified: both sources are vendor pages with no traceable measurement [P1][P2], so their distortion and loudness figures are left out. A checked paper puts small speakers' useful low limit at "below 100 Hz negligible ... as high as several hundred hertz" [A1]) |
| Laptop speaker | ~100-200 Hz to 15-16 kHz | Steep below ~130-200 Hz on ordinary thin laptops; better ones reach ~80-100 Hz | Common peaks: a boxy 300-800 Hz resonance, a ~1 kHz driver/chamber peak, a lifted presence region, and treble peaks and dips from the cavity [L1-L4] (unchecked) |
| Consumer earbuds (sealed) | 20 Hz to ~15-19 kHz with a good seal | Seal-dependent: a 0.5 mm leak cuts ~15 dB at 50 Hz and almost nothing at 500 Hz | Tuned with a bass shelf of +3 to +8 dB below 100-150 Hz and a 1-5 kHz "ear gain" rise. On averaged measurements, in-ear models give ~4 dB more at 100 Hz than over-ears [E1][E2] (the 4 dB matches a checked paper: the preferred in-ear target has "an additional 4 dB of bass" over the over-ear target [H1]) |
| Professional in-ear monitors | ~20 Hz to 16-20 kHz | Flat or mildly lifted bass | Tuned to a perceptually flat target, with a deliberate 2-5 kHz rise because the outer ear is bypassed; above ~6-10 kHz, response depends on how deep they sit [I1-I3] (unchecked) |
| Studio headphones | ~20 Hz to 20 kHz | Bass +5-6 dB over the old flat-field references | Tuned to a target, not flat. A standard from 1990 recommends a diffuse-field target, but listening tests favour a room-loudspeaker target with more bass; an in-ear target adds 4 dB more [H1] (**checked**). One database of 7,000+ measurements shows a spread of roughly ±13 dB from 100 Hz to 10 kHz [H2] (unchecked) |
| Nearfield monitors | 3-4 in woofer ~70-90 Hz; 5 in ~50 Hz; 6.5-7 in ~40-50 Hz; 8 in ~35-40 Hz | The room changes the bass more than woofer size does: modes, corners, nulls | A measured control room showed peaks at 30-60 Hz and a dip near 125 Hz [M1][M2] (unchecked) |

So **only headphones, in-ear monitors, sealed earbuds and monitors play anything under ~80 Hz.** The engine's agreed "beefy" band (28-65 Hz) is inaudible on phones and laptops, and much of it is lost on earbuds that do not seal. There it can only be heard through its harmonics.

## The band every device carries: 1-5 kHz

The ear is most sensitive at roughly 2-5 kHz, peaking near 2-4 kHz. Two things cause it. The equal-loudness contours show bass and extreme treble need much more pressure to sound equally loud, most of all at low listening levels. And the ear canal resonates near 2.5-3 kHz [S1][S2]. Every device in the table reproduces this band, so the sound's identity has to live here: the engine's firing harmonics, the tyre squeal (0.8-1.3 kHz), the material of a hit. The same sensitivity makes it the harshness band: 2-5 kHz on phones, 3-8 kHz on earbuds [T1]. Boosts there are small, and resonances are cut rather than the master dulled.

## Translating a mix across devices (standard practice)

- **Keep the essentials in 400 Hz-6 kHz.** A temporary band-pass of 400 Hz-6 kHz is the usual small-speaker check [T1][T2].
- **Do not leave bass information only in the sub-bass.** Give it harmonics in 100 Hz-1 kHz, so pitch and rhythm survive on a phone [T1][T3].
- **Mud lives at 150-500 Hz, mostly 200-400 Hz.** Make small cuts where parts mask each other, not a scoop [T1].
- **Air at 12-16 kHz, +0.5 to +1.5 dB, and only if the mix is dark.** On consumer devices, too much reads as tinny [T1].
- **Keep below ~200-300 Hz mostly mono.** Width belongs higher up. Effects that make width from delay or phase (very short delays, chorus, flanging, phasing, mid/side tricks) partly cancel when a phone or laptop sums or barely separates the channels. That gives comb filtering and parts that go hollow or vanish. Width made of truly different sounds survives as a change in level [N1][N2].
- **Dynamics:**
  - glue compression around 2:1 with 1-3 dB of gain reduction, a 10-30 ms attack and a 100-300 ms release;
  - a final limiter at a -1 dBTP ceiling, with 1-3 dB of gain reduction (rarely 4);
  - more loudness from compression does not replace missing bass, and over-limiting is what turns harsh on headphones and monitors [D1].

## Bass on speakers that cannot play it: harmonics

Engineers use psychoacoustic bass enhancement, as a checked paper describes it [A1]:

1. A low-pass splits off the bass below the small speaker's range.
2. A nonlinear device makes harmonics from that branch.
3. A second filter shapes those harmonics.
4. They are added back to the signal at a gain.

On a small speaker the direct path can also be high-passed, so it no longer spends cone travel on bass it cannot radiate (travel quadruples for every octave down). The ear rebuilds the pitch from the harmonics: the "missing fundamental" or residue pitch. A small speaker plays harmonics efficiently, and they fall where hearing is more sensitive [A1] (**checked**).

- **Which harmonics.** The 2nd and 3rd first, then a run of consecutive ones up to the 4th or 5th. A single partial can be heard as a different note, and the higher orders turn buzzy. Even harmonics sound smoother; odd ones give edge but grate sooner [B1][B2].
- **How much.** No single THD figure fits, since THD hides how the energy splits across harmonics. A subtle setting is a few percent THD within the processed bass band: turned up until the bass line is present on a small speaker, then backed off before it reads as a distorted layer [B1][B3].
- **Where to split, and the blend.**
  - Saturate a copy of the bass, then high-pass that copy at 100-150 Hz so it adds no sub or fundamental of its own.
  - Optionally low-pass it at 3-5 kHz against fizz.
  - Blend it 12-18 dB under the dry signal (13-25% of its amplitude).
  - Leave the original bass, sub included, dry.

  Full-range systems then keep their clean low end, and small speakers gain the harmonics [B4] (unchecked; it agrees with [A1]'s structure).
- **In the browser's audio graph:**
  - a biquad low-pass at ~100-160 Hz feeds a gain (drive), then a waveshaper;
  - the waveshaper is a soft, near-linear curve with `oversample = "4x"`;
  - after it come a high-pass, then a low wet gain, summed with the dry path.

  The wet branch can also subtract its own unshaped input, so it adds only the new harmonics [W1]. Oversampling in `WaveShaperNode` up-samples before the curve to avoid some aliasing, with `none`, `2x` and `4x` [W2] (**checked**). Pitfalls [W1]:
  - **Aliasing:** harmonics above Nyquist fold back as inharmonic tones; `4x` reduces it but does not remove it.
  - **DC offset:** an asymmetric curve, the kind that makes even harmonics, adds an offset, so put a high-pass after it.
  - **Intermodulation:** shaping the full band makes sum and difference tones between unrelated sounds, heard as grit. Shaping only the bass branch avoids it.
  - **Phase:** a filtered branch summed with dry is not a perfect crossover, so check the sum with an analyser.

## What this means for the game's tail

Today's master: EQ (28 Hz high-pass, -1 dB at 300 Hz, +0.8 dB shelf at 10 kHz), then glue compression (-12 dB threshold, 2:1, 20 ms, 300 ms), then the limiter (-3 dB, 20:1, 2 ms, 100 ms), then a soft -1 dBFS ceiling. It already matches the dynamics and air practice above. To make it translate:

1. **A bass harmonic branch on the master, ahead of the glue compressor, aimed at laptops and earbuds that do not seal** (their bass is gone below ~130-200 Hz, which low harmonics reach). Phones are out of its reach: a phone's ~300-500 Hz floor would need the 6th-10th harmonics of 28-65 Hz content, which turn buzzy [B1], so on a phone the engine stays heard through its own firing harmonics in 150 Hz-5 kHz.
   - a low-pass at ~100 Hz feeds the drive, then a soft symmetric waveshaper (`4x`), then a high-pass at ~105 Hz; a symmetric curve makes only odd harmonics, so what passes is the 3rd and 5th of 28-65 Hz content (3 x 35 = 105, 5 x 28 = 140); content under ~35 Hz is carried by its 5th alone;
   - symmetric, so no DC offset to remove;
   - blended about 15 dB under dry (18% of its amplitude), with the dry path untouched.

   It is measured, not judged by ear: the branch adds at most a few percent THD to a 50 Hz engine tone at the master. On a laptop-speaker model (high-pass at 150 Hz), the harmonics of 30-65 Hz content come up by a stated gain over no branch. On a full-range model, the sub-bass level is unchanged within 0.5 dB, and the worst-case pre-ceiling peak still holds -1 dBFS (its margin is 0.03 dB today).
2. **The identity band, 1-5 kHz:** no boost on the master; levels there are checked per bus. The +0.8 dB shelf stays at 10 kHz, out of the harshness band.
3. **Mono:**
   - the panners are equal-power and the bed's one-shots use a seeded pan, so those sum safely;
   - the reverb send and any stereo bed loop are checked in a mono sum (no part loses more than ~3 dB);
   - below ~200 Hz stays centred.
4. **A small-speaker check in the mix tests:** render the defaults through a 400 Hz-6 kHz band-pass and confirm each bus's reference sound is still within its window. The engine must stay audible through its harmonics alone.
5. **True peak:** the ceiling holds sample peaks at -1 dBFS. Inter-sample overs are not measured: add a 4x-oversampled peak read to the worst-case row, and lower the ceiling if it finds overs.

## Sources

- [A1] Larsen, Aarts, *Reproducing Low-Pitched Signals through Small Loudspeakers*, J. Audio Eng. Soc. 50(3), 2002: https://www.sps.tue.nl/rmaarts/RMA_papers/aar02f.pdf (checked)
- [H1] Olive, *The Perception and Measurement of Headphone Sound Quality: What Do Listeners Prefer?*, Acoustics Today 18(1), 2022, doi 10.1121/AT.2022.18.1.58 (checked)
- [W2] MDN, `WaveShaperNode.oversample`: https://developer.mozilla.org/en-US/docs/Web/API/WaveShaperNode/oversample (checked)
- [P1] https://jonesconsortium.com/smartphone-speaker-volume-quality-test (read; looks generated: future-dated, unnamed units)
- [P2] https://voxbooster.com/blog/smartphone-speaker-nonlinear-distortion-maximum-spl-statistics-2026/ (not read)
- [L1] https://www.notebookcheck.net/Laptops-101-Designing-a-capable-laptop-audio-subsystem.430253.0.html; [L2] https://wwmm.github.io/easyeffects/guides/guide_1.html; [L3] https://www.digit.in/features/laptops/the-science-of-laptop-audio-engineering-sound-in-limited-spaces.html; [L4] https://www.mattmaldre.com/2021/03/05/test-speakers-audio-quality/
- [E1] http://www.jeroenbreebaart.com/papers/jasa/jasa2017.pdf; [E2] https://eronix.in/journal/how-earbuds-are-tuned/
- [I1] https://crinacle.com/graphs/iems/; [I2] https://crinacle.com/2020/04/08/graphs-101-how-to-read-headphone-measurements/; [I3] https://www.soundonsound.com/techniques/designing-measuring-reference-headphones
- [H2] https://www.sonarworks.com/blog/research/white-paper
- [M1] https://www.soundonsound.com/techniques/elephant-control-room; [M2] https://www.prosoundweb.com/monitoring-beyond-the-loudspeaker-room-interaction-measurement-calibration-low-frequency-control/
- [S1] https://www.fabfilter.com/learn/science-of-sound/perception-of-frequency-and-loudness; [S2] https://www.soundonsound.com/techniques/crafting-loud-mixes-sound-great
- [T1] https://www.waves.com/tips-for-great-mixes-on-small-speakers; [T2] https://www.sonarworks.com/blog/learn/make-your-mix-sound-great-on-small-speakers; [T3] https://edu.garnishmusicproduction.com/mastering-portability/
- [N1] https://gazillionindustries.com/mono-compatibility/; [N2] https://riseupmastering.com/docs/mono-compatibility/
- [D1] https://csuebmusic.github.io/mus381/module-02-audio-editing-mixing/lessons/09-reading-audacity-dynamics.html; https://mixingandmastering.ai/blog/limiter-settings-for-mastering
- [B1] https://www.soundonsound.com/techniques/better-bass; [B2] https://adamjhill.com/AJHILL/wp-content/uploads/2017/05/Hill-Hawksford-CEEC-2010.pdf; [B3] https://musicproductionwiki.com/bible/exciter; [B4] https://riseupmastering.com/docs/saturation-bass-small-speakers/
- [W1] MDN `WaveShaperNode` and `BiquadFilterNode` pages, with the research model's worked graph: https://developer.mozilla.org/en-US/docs/Web/API/WaveShaperNode
