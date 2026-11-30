# Engine sound from a model of the engine: what is published, and what damage does to it

Consolidates three Perplexity answers of 2026-11-29 (engine damage and sound; layout and sound character; synthesis models), checked here on 2026-11-29. A claim is kept only where its cited source was opened and says it; the rest is listed under **Dropped**. Perplexity's own prose and its source numbering were not trusted: two of its claims were attributed to sources that do not contain them.

## Verified

### How a layout fires (sources opened: columbuscorvette.com, howengineswork.com, github.com/geoffmyers/engine-sound-lab)

- A four-stroke cylinder fires once per 720 degrees of crank, so a z-cylinder engine fires z x rpm / 120 times a second (howengineswork.com/engines/piston/sound).
- GM V8s number the driver-side cylinders 1, 3, 5, 7 and the passenger side 2, 4, 6, 8. A cross-plane V8 and a flat-plane V8 both fire every 90 degrees overall; the old Chevrolet small-block and big-block order 1-8-4-3-6-5-7-2 fires odd-even-even-odd-even-odd-odd-even, so each bank's pulses are unevenly spaced (columbuscorvette.com/wp/?page_id=6794, "Z06 and ZR1 C8 Corvette's Flat-Plane Crankshaft - What & Why?"). The flat-plane Corvette order 1-4-3-8-7-6-5-2 alternates banks and spaces each bank's pulses evenly (same page).
- Per bank, a cross-plane V8 hears gaps of 180-270-180-90 degrees; a flat-plane bank hears an even 180 (howengineswork.com). The BMW S65 preset of Engine Sound Lab states the same as 270-180-90-180 and names it the source of the burble (github.com/geoffmyers/engine-sound-lab, README).
- Spectrally: an even firing puts all the energy on every N-th harmonic of rpm / 120 (N pulses a cycle); uneven firing spreads it over the in-between harmonics, which the ear hears as roughness (howengineswork.com, "the exhaust as a signal"). The same site's point that the difference is in which bank each pulse leaves by, not in the crank, is why a model needs per-bank collectors that are summed at the outlet.
- Engine orders sit at integer and half-integer multiples of the crank frequency (the half step is the 720-degree cycle); a V8's strongest line is the 4th order, its firing frequency (arXiv 2603.07584, section I and IV-A).

### Published model families (sources opened: arXiv 2603.09391, arXiv 2603.07584, Engine Sound Lab)

- Pulse-Train-Resonator model (Doerfler and Wyse, arXiv 2603.09391): each cylinder is a pulse train at its firing phase (a standard V8 order with cylinders 1-4 summed on one bank and 5-8 on the other), sent through Karplus-Strong resonators for the exhaust: two independent resonators, one a bank, whose outputs go into a final shared resonator for the common pipe. Torque (load) gates the combustion-related noise by a power of its value, and a separate deceleration-fuel-cutoff path leaves only air-flow noise.
- Engine Sound Lab (Myers, GPL-3.0): the crank angle advances every sample; at each cylinder's firing angle an exhaust pulse is made, shaped by rpm, load and cylinder size and delayed by that cylinder's header length; exhaust is routed per bank (one collector, an X-pipe, or dual pipes in stereo); 27 layouts with published firing orders. An engine grows about 18 dB from idle to full throttle near the limit by its own claim (not measured here).
- Analysis-driven procedural synthesis (arXiv 2603.07584): harmonic oscillators at each order from recordings, plus pink-noise amplitude modulation for cycle-to-cycle combustion variability and a parallel bank of Karplus-Strong exhaust resonators; its two output channels are two decorrelated realisations "analogous to two exhaust paths".
- "Physically informed car engine sound synthesis for virtual and augmented environments" is by Baldan, Lachambre, Delle Monache and Boussard (SIVE workshop, Arles, March 2015), as the reference list of arXiv 2603.07584 gives it, not "Fontana 2016" as the Perplexity answer had it.

### The gas path (sources opened: nvhlab.com, a journal paper)

- Raw exhaust-orifice noise is engine orders; a four-cylinder's second order dominates; sharper pressure pulses add high harmonics. Above about 500 Hz flow noise takes over, its radiated power growing about as the 4.5th power of gas velocity (measured slopes 4.21 to 5.48). An air cleaner's volume acts as an expansion chamber with roughly 10-20 dB of attenuation. Twin tailpipes couple: combined-length modes at 244.8 and 261 Hz reinforced each other in one case (nvhlab.com/learn/noise-sources/intake-and-exhaust-noise).
- Intake noise depends on load and ranges 10-15 dB from idle to full load; exhaust noise changes by 15 dB from no load to full load; both figures are the paper's, taken from J. H. Smith, An Introduction to Modern Vehicle Design (2002), p. 219 (Am Quoc Do, "Analyzing the Sources of Noise in Internal Combustion Engines", J. Technical Education Science 20(1), 2025, section 3.3).

### What damage does (sources opened: Burdzik et al., the same journal paper)

- A preliminary, qualitative study put sound-level meters at five points outside a standing car idling at 600 rpm and measured cars with engine damage before and after repair. Its damages were a water pump and a timing belt. Result: the sound is mostly low frequency (octave bands centred at 31.5 and 63 Hz); every damaged engine was louder and quieter after repair; the biggest before-and-after change was in the 1000-8000 Hz band; the level depends on the microphone point (Burdzik, Folega, Konieczny, Wieczorek, Fabis, "Research on influence of damages of car vehicle combustion engine on noise level", J. Measurements in Engineering 1(3), 2013, conclusions).
- Gasoline knock: a flame front 10-100 times faster than normal combustion makes pressure waves that hit the cylinder walls and give the metallic ping; it is often not heard at high rpm for other engine noise (Do 2025, section 2.1). Piston slap and bearing clearance are impact sources; a main-bearing clearance cut by 0.024 mm lowered the level at a point 1 m away by 1.2 dBA (Do 2025, sections 3.1-3.2).
- Mechanical sources the paper lists: exhaust, intake, fan, combustion, piston slap, accessories and belt, valve system; engine noise at 1 m is typically 80-110 dBA (Do 2025, section 1).

## Dropped (not verified)

- The Perplexity answer's listening guide to damage (a cracked intake hisses or whistles, a perforated muffler is deeper and louder, a cracked manifold ticks or rasps, a loose heat shield rattles at one rpm) and its remedies: plausible and used as the model's design (`partsOf`), but no source opened says them. The cited NVH diagnostic page (scribd) was not opened, nor was the air-leak band 315-3150 Hz it was credited with.
- "About 78 dBA at 50 ft for engine and combustion sources and 85 dBA for exhaust" (TRB Special Report 152): the PDF could not be fetched (connection reset), and the answer cited a ScienceDirect "flow noise" overview for it, which does not carry it.
- "Knock intensity has been experimentally linked to structural resonance of the engine" (credited to the Extrica paper): the paper opened does not mention knock.
- Layout prose with no source opened: inline-four secondary forces, inline-six and flat-six balance, the "exotic" versus "burbling" character of flat-plane and cross-plane, firing-order effects on order spectra from a crankshaft-layout paper (SAE 2025-32-0021), an equal-length manifold's effect on half orders (ScienceDirect S0003682X17309155), intake noise as the greatest source at a measurement point (Atlantis Press), the Autopian, Car and Driver and RC30 articles.
- The synthesis-model table's statements about Baldan et al. (throttle modulating the ignition amplitude; the exhaust-resonance model) and the cylinder-pressure approach of Xie et al. (2023): the SIVE PDF returned 403 and the Sage paper was not opened.

## Used in this game

The cross-plane V8 layout of the police, muscle, truck and monster classes (`LAYOUTS` in `present/motor-tone.ts`) is the firing order above; the kernel gives each bank its own collector and sums them in one muffler and outlet, so the in-between orders cancel (worked here from the gaps above: the two banks' cycle-rate lines are equal and opposite). Measured here against the voice that shipped before the model, that leaves no more of 28-65 Hz at the redline than the cycle-rate line (rpm / 120 Hz) of a bank's uneven pulses; see `docs/ARCHITECTURE.md` (Audio).
