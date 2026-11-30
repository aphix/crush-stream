# Tyre sound: how games drive it, what real tyres do

Three Perplexity answers (2026-11-29: tyre sound in driving games; tyre sound by slip and surface; tyre/road noise spectrum and level) were the leads. Only the
claims below were re-checked against the cited source on 2026-11-29; everything else in those answers is dropped (list at the end).

## Verified

- **A shipped sim's tyre sound is a lookup on slip.** Heitbrink and Cable (NADS, University of Iowa, "Design of a Driving Simulation Sound Engine", DSC 2007,
  `nads-sc.uiowa.edu/bio_pub_pdf/Heitbrink_&_Cable_-_Design_of_a_Driving_Simulation_sound_engine.pdf`): road noise is modelled "one sound source per tire"; samples
  recorded at 30 and 60 mph are cross-faded by speed, low-pass filtered to isolate the tyre; the amplitude is a speed-vs-amplitude chart times a weight-on-tyre-vs-amplitude
  chart; and "Tire squeal sounds are implemented by taking the tire slip percentage and looking up the value on a tire slip versus amplitude graph. No frequency shift is
  performed for the tire slip sound." Each road type is a sample set with its own pitch and amplitude modifier.
- **Games make tyre sound louder than real, on purpose** (designingsound.org, "Vehicle Engine design - Project CARS, Forza Motorsport 5 and REV", 2014-08-11):
  Stephen Baysted: "Because the player is obviously not really driving, one is forced to give sonic clues to help them drive - one of these is making the tyre sounds much
  louder than they are in real life so the player understands the limits of grip and traction." Greg Hill, on an iRacing build: "you can hear the thresholds of grip from
  rolling to scrubbing tyres and then total grip loss." Forza (Nick Wiswell) drives its audio from hundreds of physics parameters.
- **Which tyre mechanism sounds where** (Blom, TU/e report DCT 2004.20, `pure.tue.nl/ws/files/4443599/614289.pdf`): vibrational mechanisms are mostly below 1000 Hz,
  aerodynamic ones mostly above. Tread impact 300-1500 Hz (set by tread-block length and speed); texture impact 800-1250 Hz; belt resonances 600-1300 Hz; torus cavity
  resonance 230-280 Hz; pipe resonances 900-2000 Hz; Helmholtz resonances 1-2.5 kHz; air pumping above 1000 Hz. Stick-slip "is considered to be very important in
  situations where great tangential forces are applied to the tyre, such as during acceleration, braking or cornering. During free rolling ... much less important."
  Stick-snap (above 1-2 kHz) is unimportant on a road covered with a thin layer of dirt. The report also says the 1 kHz spectral peak's cause is not settled.
- **One broad peak at about 1 kHz** (Sandberg, "Tyre/road noise - Myths and realities", VTI särtryck 345, Inter-Noise 2001, `diva-portal.org/smash/get/diva2:673693`):
  across 50 car tyres on a drum at 90 km/h, one or two third-octave bands at 800-1000 Hz dominate; "approximately 70 % of the A-weighted sound energy is produced within
  the 1000 Hz octave", and without the peak the overall level would be about 6 dB lower. Listening, no tones are heard but a pronounced colouring of the sound.
- **Level against speed is logarithmic** (same paper): L = A + B log V, with tyre/road noise dominating a modern car's exterior noise at constant speed in all but first gear.
- **Surface and tyre ranges** (same paper): a 17 dB(A) range between the quietest and noisiest surfaces measured (CPX at 80 km/h; 9-11 dB(A) among surfaces safe for general
  use), and about 10 dB(A) between the best and worst of nearly 100 tyres on one surface. Texture depth predicts level only for very rough surfaces.
- **Slip raises noise, but not linearly** (SILVIA Deliverable 07, "Recommendations on Specific actions for Tyre and Vehicle Requirements", the document at
  `diva-portal.org/smash/get/diva2:1716815`; its Figure 49 is adapted from Schwarz 1998): in pass-by tests "when the tyre slip goes up to 1 % of the rotational speed of
  the tyres, the noise increase can be as much as 3 to 4 dB(A)", the spread is wide, and there is "not truly a linear relationship between tyre slip and noise".

## What it means here (ours, not from the sources)

- `markInk(slip)` (squeal from the marks' slip, threshold `MARK_SLIP`) is the Iowa design: one slip-to-amplitude curve per wheel, no pitch change from slip. Game tyre
  voices that are louder than real are the shipped norm, so a squeal level is a mix decision, not a measured SPL.
- The real 1 % slip figure is slip ratio of rotational speed. The game's `slip` is a 0-1 presentation value from sideways speed, braking lock and launch spin, so the
  two scales must not be equated.
- Per-surface timbre (gravel, sand, mud) has no source here: the sound character per surface is a design choice.

## Not verified, dropped

- SIREN and VIRTTEX (Blommer) descriptions of tyre streams; the "low growl to hiss to squeal" progression of a published game-audio description; Forza saying a shifted
  squeal threshold improves feedback (not on the page cited for it).
- Every surface-by-surface sound description (gravel clicks, sand hiss, mud slurps, wet-road hiss), locked-wheel and wheelspin sound descriptions, and the squeal "harmonics"
  claim: no cited source found stating them.
- The speed exponent of tyre noise power (`p^2` proportional to `U^k`, k near 4 at low and high bands, below 2 near 630 Hz) and its 3 dB / 1.6 dB per 20 % examples: the
  source is paywalled (ScienceDirect) and was not read.
- "Up to 12 dB(A)" from slip in driving and braking tests; the 68 dB(A) slick-tyre level and the +3 dB for a 34 % void ratio (the Perplexity answers cite a UNECE ACEA
  presentation not opened here).
- **Wrong in the answers:** "tyre-cavity resonance 1-2.5 kHz". Blom lists 1-2.5 kHz for Helmholtz resonances of tread cavities; the torus cavity resonance is 230-280 Hz.
- **Mis-cited in the answers:** the "17 dB(A)" and the "3-4 dB(A) at 1 % slip" were attributed to a "Sustainable Road Surfaces" report; they are in the two documents named
  above (Sandberg 2001 and SILVIA D07).
