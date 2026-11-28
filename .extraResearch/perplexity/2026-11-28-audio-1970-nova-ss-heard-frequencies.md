> Question: A 1970 Chevrolet Nova SS: what frequencies, in Hz, does a listener actually hear and feel from its engine and exhaust at idle, under acceleration and at high revs? What has been measured or published about the frequency content of this car's sound or of the engines it was sold with, and how was it measured? Cite sources.

For a 1970 Chevrolet Nova SS, there is no widely available published FFT or octave-band measurement made specifically on an original Nova SS. The most defensible answer combines the car’s engine speed, cylinder count, firing order, exhaust configuration, and measurements from comparable Chevrolet engines and vehicles.

## Expected dominant frequencies

For a four-stroke engine with \(N\) cylinders, the overall firing frequency is approximately

\[
f_\mathrm{fire}=\frac{N \times \mathrm{RPM}}{120}.
\]

A small-block V8 therefore produces eight combustion events per crankshaft revolution in the combined exhaust stream:

\[
f_\mathrm{fire}=\frac{\mathrm{RPM}}{15}.
\]

A six-cylinder Nova engine produces

\[
f_\mathrm{fire}=\frac{\mathrm{RPM}}{20}.
\]

These are **fundamental pulse rates**, not the complete sound. Real exhaust noise contains harmonics, intake and valvetrain noise, resonances, and irregularities caused by the crankshaft and exhaust layout.

| Operating condition | Small-block V8 combined firing fundamental | Each-bank V8 pulse rate, approximately | Inline-six firing fundamental |
|---|---:|---:|---:|
| Idle, 700 rpm | 47 Hz | 23 Hz average, but uneven pulse spacing | 35 Hz |
| Idle, 900 rpm | 60 Hz | 30 Hz average | 45 Hz |
| Moderate acceleration, 2,000 rpm | 133 Hz | 67 Hz average | 100 Hz |
| Strong acceleration, 3,500 rpm | 233 Hz | 117 Hz average | 175 Hz |
| High revs, 5,000 rpm | 333 Hz | 167 Hz average | 250 Hz |
| High revs, 6,000 rpm | 400 Hz | 200 Hz average | 300 Hz |

A Chevrolet small-block V8’s common firing order is 1-8-4-3-6-5-7-2.[1] The cross-plane crankshaft makes the pulses evenly spaced in the **combined** exhaust but unevenly spaced down each bank; this irregular bank timing is a major source of the familiar “burble.”[2][4]

The table gives the principal periodic components. Stronger audible components commonly occur at integer multiples:

\[
2f,\;3f,\;4f,\ldots
\]

Thus, a V8 turning 3,500 rpm can have a low-order fundamental near 233 Hz, with prominent energy potentially near 466, 699, 932 Hz and higher. Exhaust-system resonances can amplify particular bands independently of the engine-order frequencies.

## What a listener hears

### At idle

At roughly 650–900 rpm, a V8’s combined firing fundamental is about 43–60 Hz. That is near the lower limit of ordinary hearing, so the listener often experiences it as a **low pitched rumble and vibration**, rather than a clearly defined musical note. The second through fourth harmonics—roughly 90–240 Hz in this speed range—are usually more audible.

A V8 with separate left and right exhaust paths can sound more irregular than the combined firing frequency suggests. Each tailpipe receives only one bank, and the cross-plane crank produces uneven gaps between pulses. That uneven spacing is documented as a defining feature of the classic small-block-V8 sound.[2][4]

An inline-six version, at the same idle speed, has a 33–45 Hz firing fundamental. Its pulses are more evenly spaced than those of a cross-plane V8 bank, so its exhaust generally sounds smoother and less “lumpy,” although the vehicle and muffler arrangement strongly affect the result.

### Under acceleration

At 2,000 rpm, a V8’s combined firing rate is about 133 Hz. This frequency is squarely audible, while its harmonics add much of the apparent rasp, fullness, or sharpness. A published exhaust discussion gives the same example: a V8 at 2,000 rpm produces approximately 133 pulses per second.[1]

At 3,000–4,000 rpm, the V8 fundamental rises to 200–267 Hz, with substantial harmonic energy extending through several hundred hertz and into the kilohertz range. The sound becomes more clearly pitched, louder, and more directional, while the body and seats respond mainly to the low-frequency pressure pulses and structure-borne vibration.

### At high revs

At 5,000–6,000 rpm, the V8 fundamental reaches about 333–400 Hz. The low-order harmonics then occupy approximately 667–1,200 Hz, with combustion-transient energy extending well above that. One published summary of cross-plane V8 acoustics describes the main tone as ranging from roughly 40 Hz at idle to about 400 Hz at 6,000 rpm, with prominent fourth-, eighth-, and twelfth-order components.[5]

That “fourth-order” description refers to four firing events per crank revolution when the engine is considered as a whole in the conventional engine-order framework:

\[
f_4=4\frac{\mathrm{RPM}}{60}=\frac{\mathrm{RPM}}{15}.
\]

It is the same numerical frequency as the V8’s total firing rate.

## What has actually been measured or published

### Comparable Chevrolet V8 measurements

Car and Driver published FFT plots of tailpipe recordings from several engines, produced by NVH specialists at Sound Answers.[4] The plots were made by recording sound at the tailpipes during runs through the gears and transforming the time-domain signals into frequency spectra. The article specifically discusses the irregular pulse pattern of Chevrolet-style cross-plane V8s, although it is not a measurement of a 1970 Nova.

A vehicle-exterior-noise measurement guide from Brüel & Kjær shows how engine-related peaks appear in actual vehicle spectra. It identifies peaks near 63 and 125 Hz as engine-firing components and notes that a peak around 1 kHz can instead reflect an exhaust-system resonance.[8] This is useful evidence that measured vehicle sound consists of both engine-order lines and resonant peaks from the exhaust system.

### Published engine-order calculations

A technical explanation of engine sound gives the general relationship

\[
f=\frac{n\,s}{120},
\]

where \(n\) is the number of equally spaced firing events and \(s\) is engine speed in rpm.[7] Applying that relationship gives the V8 and inline-six values above.

A Chevrolet small-block V8 reference describes the combined V8 firing rate as 60 Hz at 900 rpm and explains that the uneven 90°, 180°, 270°, and 180° pulse gaps in each bank create the characteristic bank-specific burble.[2]

### Measurements of related Chevrolet engines

An owner report for a Chevrolet 250 inline-six describes a phone spectrum-analyzer reading with a prominent peak at 173 Hz.[3] The reported engine speed and microphone/phone setup are not sufficiently documented to treat that number as a controlled laboratory measurement, but it is consistent with the expected firing frequency near 3,460 rpm:

\[
\frac{6(3460)}{120}\approx173\ \mathrm{Hz}.
\]

This illustrates why engine rpm is essential when interpreting a frequency measurement.

By contrast, a formal acoustic study of a modern Chevrolet Cruze recorded engine sound with a recorder positioned under the hood near the cylinders, using a stated 200–7,000 Hz bandwidth and calibration/normalization procedure.[9] It found broad spectral energy rather than only isolated firing lines. That study is not directly transferable to a 1970 Nova, but it demonstrates the type of instrumentation and measurement procedure needed for a defensible engine-spectrum result.

## What the listener physically feels

The frequencies most likely to be **felt** are generally the low-frequency components below roughly 100–150 Hz, especially when amplified by the exhaust, body panels, mounts, or cabin modes. These can appear as:

- Seat, floor, and steering-wheel vibration near engine-order frequencies.
- Exhaust “drone” when a harmonic coincides with a pipe, muffler, or cabin resonance.
- Pressure pulses felt close to the tailpipe or behind the car.
- Additional vibration from firing imbalance, engine mounts, driveline components, and body resonance.

The exact spectrum of an individual Nova depends heavily on whether it has a 307, 350, 396, or six-cylinder engine; camshaft and idle speed; headers or stock manifolds; dual or single exhaust; muffler type; tailpipe length; ignition condition; and measurement position. Consequently, the calculated values identify the engine-related frequency framework, but they cannot substitute for a recording and FFT of that particular car.

A proper measurement would use a calibrated measurement microphone at a defined distance—such as 0.5 or 1 m from each tailpipe and near the driver’s ear—plus a tachometer or crank-angle reference. The recording should be sampled at least at 44.1 kHz, analyzed with an FFT or order-tracking system, and reported in sound-pressure level versus frequency for steady idle, fixed-rpm acceleration points, and full-load runs. That would separate engine-order lines from exhaust resonances and broadband combustion, valve, intake, and road noise.

[1] Exhaust drone with engine swaps - solved (https://ls1tech.com/forums/conversions-swaps/1718591-exhaust-drone-engine-swaps-solved.html)
[2] Chevrolet small-block V8 (1955) — the affordable V8 (https://www.howengineswork.com/timelines/engines/small-block)
[3] Present Chevrolet & GMC Truck Message Board Network (https://67-72chevytrucks.com/vboard/showthread.php?t=847140)
[4] The Physics of Engine Notes, Or: Why a Toyota V-6 and Porsche Flat-Six Sound So Different (https://www.caranddriver.com/features/a15107374/this-is-why-various-engine-types-sound-so-different-feature/)
[5] Hooked on Sonics: Why Engines Sound How They Do (And Why We ... (https://www.hagerty.com/media/maintenance-and-tech/hooked-on-sonics-why-engines-sound-how-they-do-and-why-we-love-v-8s/)
[6] Tech Tip: Finding the Right Level of Exhaust Noise (https://www.underhoodservice.com/tech-tip-finding-the-right-level-of-exhaust-noise/)
[7] Rev 2 (https://rc30.yolasite.com/resources/Articles/Firing_Order/RC30Sound101107R2P.pdf)
[8] Measurement of Vehicle Exterior Noise using the portable (https://www.bksv.com/media/doc/bo0333.pdf)
[9] Spectral analysis of acoustic car noise - IOP Science (https://iopscience.iop.org/article/10.1088/1757-899X/412/1/012055/pdf)
[10] Z06 and ZR1 C8 Corvette's Flat-Plane Crankshaft (https://columbuscorvette.com/wp/?page_id=6794)
