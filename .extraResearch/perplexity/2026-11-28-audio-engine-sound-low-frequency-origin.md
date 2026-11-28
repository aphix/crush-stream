> Question: For a piston engine in a road car, what determines the frequencies present in the sound a listener hears from the exhaust and the engine, and where does the energy sit across the spectrum at idle and at full throttle? What has been measured, in Hz and dB, for engines of different cylinder counts and sizes? Cite sources.

For a conventional **four-stroke piston engine**, the strongest exhaust tone is set primarily by crankshaft speed and the number of cylinders:

\[
f_{\text{firing}}=\frac{N}{120}n
\]

where \(N\) is engine speed in rpm and \(n\) is cylinder count. Equivalently, the principal engine order is \(n/2\): a four-cylinder has a second-order tone, a six-cylinder a third-order tone, and a V8 a fourth-order tone.[1][2]

## What determines the sound spectrum

- **Engine speed:** Every order rises linearly with rpm. At 600 rpm, a six-cylinder’s main order is \(3(600/60)=30\) Hz; at 6000 rpm it is 300 Hz. A V8’s fourth order is 40 Hz at 600 rpm and 400 Hz at 6000 rpm.[2]
- **Cylinder count and firing interval:** More cylinders produce more combustion events per crankshaft revolution. A four-stroke four-cylinder produces two firing events per revolution, a six-cylinder three, and a V8 four.[1][8]
- **Firing order and crank geometry:** Evenly spaced firing tends to reinforce the principal order and selected harmonics; uneven spacing, V-angle, crankshaft design, and firing order add or redistribute other orders.[2][7]
- **Harmonics:** Combustion pulses are not sinusoidal, so energy appears at integer multiples of the firing frequency—commonly the second, third, and higher harmonics.[1][2]
- **Load and combustion:** Throttle, cylinder pressure, injection or ignition timing, mixture, and exhaust temperature change the amplitude and high-frequency content. Mechanical and combustion-related components can extend well above 1 kHz, while the strongest low-frequency engine-order energy is often below roughly 600 Hz.[10]
- **Acoustic system:** Exhaust manifolds, pipes, mufflers, catalytic converters, engine-bay panels, intake ducts, and the cabin selectively amplify or attenuate frequencies. Thus the listener hears the engine’s source spectrum filtered by the vehicle.

The **engine-bay sound** additionally contains valve-train, timing-chain, accessory, piston-slap, bearing, intake, and cooling-fan noise. These can occur at crankshaft orders, camshaft orders, accessory rotational orders, and broadband combustion frequencies. The tailpipe signal is usually more strongly dominated by discrete firing-order tones.

## Where the energy sits at idle versus full throttle

At **idle**, rpm is low, so the fundamental firing tone is low—often tens of hertz—and much of the acoustic energy is concentrated in the fundamental and its low-order harmonics. For example, at 600 rpm, a six-cylinder has strong calculated orders at 30, 60, and 90 Hz; a V8 has corresponding components at 40, 80, and 120 Hz.[2] An eight-cylinder engine at 650 rpm has a calculated firing-related frequency of approximately 43.3 Hz.[9]

Idle spectra can therefore sound “boomy” even when the overall level is modest: low-frequency components are readily transmitted through the vehicle structure and can excite the exhaust system and cabin. In a measured six-cylinder diesel example, exhaust energy was concentrated mainly from 40–160 Hz, with the 80-Hz one-third-octave band dominant.[3]

At **full throttle**, rpm usually rises substantially and combustion pressure increases. The same engine orders therefore move upward in frequency, while their amplitudes increase; higher harmonics and broadband combustion noise also become more prominent. A published exhaust-spectrum example measured at 1 m from a six-cylinder diesel operating at 1800 rpm and full load showed a strong 90-Hz firing tone plus prominent second and third harmonics.[1] The same source reports that full-load noise is typically about 10 dB higher than no-load noise, although the exact increase depends on engine, speed, exhaust treatment, and measurement position.[1]

A full-throttle road-car run therefore appears in an FFT or spectrogram as **diagonal order tracks**: frequency increases with rpm, with bright bands at the firing order and its harmonics. SAE-style full-throttle vehicle measurements use FFT plots in which color represents sound level in dB and the frequency axis shows the changing pitch during acceleration.[5]

## Representative frequencies

| Engine | Example operating point | Principal firing frequency | Important harmonics or related frequencies |
|---|---:|---:|---:|
| Four-cylinder, four-stroke | 600 rpm idle | \(2 \times 10=20\) Hz | 40, 60, 80 Hz…[2][4] |
| Six-cylinder, four-stroke | 600 rpm idle | \(3 \times 10=30\) Hz | 60, 90 Hz…[2] |
| V8, four-stroke | 600 rpm idle | \(4 \times 10=40\) Hz | 80, 120 Hz…[2] |
| V8, four-stroke | 650 rpm idle | About 43.3 Hz | Higher multiples of 43.3 Hz[9] |
| Six-cylinder diesel | 1800 rpm, full load | 90 Hz | Strong second and third harmonics, approximately 180 and 270 Hz[1] |
| Six-cylinder diesel | 1800 rpm, measured one-third-octave spectrum | Broad 40–160 Hz region | 80-Hz band dominant[3] |
| V8, four-stroke | 2200 rpm | \(4 \times 36.7\approx147\) Hz | 294, 440 Hz…; a generic V8 pulse example is also reported as four pulses per revolution[8] |

The 2200-rpm V8 value follows directly from the four-stroke firing-order relation; the cited automotive explanation separately states that a V8 produces four exhaust pulses per crankshaft revolution.[8]

## What “dB” measurements mean

A frequency in hertz identifies **where** a spectral component occurs; decibels identify **how large** it is. A spectrum may quote:

- **Sound-pressure level**, usually dB or dB(A), at a specified microphone distance and location.
- **Sound-power level**, normally dB(A) referenced to \(10^{-12}\) W.
- **Order amplitude**, often plotted as dB versus rpm and engine order.

These quantities are not interchangeable. The 90-Hz and harmonic example above is a measured narrow-band spectrum at 1 m from a generator exhaust, while the 40–160-Hz result is a one-third-octave exhaust measurement; neither supplies a universal dB value for all road cars.[1][3] Vehicle-specific dB levels depend strongly on microphone position, gear, road speed, intake and exhaust configuration, load, and whether A-weighting is used. Consequently, cylinder count and displacement predict the **locations of spectral lines** much more reliably than they predict their absolute dB levels.

[1] Engine Exhaust Noise Control (https://www.enoisecontrol.com/wp-content/uploads/2014/12/engine_exhaust_sound_control_barrier_wall.pdf)
[2] Why Does A V8 Sound Different Than A V6?: A Deep Dive Into The … (https://www.theautopian.com/why-does-a-v8-sound-different-than-a-v6-a-deep-dive-into-the-science-behind-engine-sounds/)
[3] 3 Noise sources – Environmental Project No. 1330 2010 – Noise ... (https://www2.mst.dk/udgiv/publications/2010/978-87-92668-34-9/html/kap05_eng.htm)
[4] Hooked on Sonics: Why Engines Sound How They Do (And Why We ... (https://www.hagerty.com/media/maintenance-and-tech/hooked-on-sonics-why-engines-sound-how-they-do-and-why-we-love-v-8s/)
[5] The Physics of Engine Notes, Or: Why a Toyota V-6 and Porsche Flat-Six Sound So Different (https://www.caranddriver.com/features/a15107374/this-is-why-various-engine-types-sound-so-different-feature/)
[6] Numbers of cylinders effect on sound (even firing)? (https://mechanics.stackexchange.com/questions/41843/numbers-of-cylinders-effect-on-sound-even-firing)
[7] SonoDyno: A Sonic Dynamometer for Engine Speed and Load ... (https://arxiv.org/html/2611.06262v1)
[8] Exhaust Noise: How Much is Too Much? (https://www.underhoodservice.com/exhaust-noise-how-much-is-too-much/)
[9] Microsoft Word - 13.docx (https://beta.iopscience.iop.org/article/10.1088/1757-899X/819/1/012011/pdf)
[10] Research Article Artificial Engine Sound Synthesis Method ... (https://pdfs.semanticscholar.org/3bc0/82381c61ec934c3093613556c4fe26111902.pdf)
