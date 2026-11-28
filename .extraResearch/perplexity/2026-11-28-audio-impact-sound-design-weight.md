> Question: The decision to settle: how to build vehicle collision sounds (metal hitting metal, glass breaking, a car hitting a wall, scraping) for a game so they read as heavy and real instead of thin. What do sound designers and published references say about how such sounds are constructed, their frequency content over time, and how loud their parts are relative to each other? What has been measured? Cite sources.

A convincing collision is best treated as a **time-structured event**, not as one loud “crash” sample: an initial impulse, deformation and resonance, material-specific debris, continuing friction or motion, and a settling tail. Published sound-design references and acoustic studies broadly agree that perceived weight comes from the relationship between these layers—especially the low-frequency impulse and the audible mid/high-frequency evidence of material deformation—not from simply maximizing loudness.[1][2][4]

## What to construct

- **Initial contact:** Use a short, broadband impact for the instant of contact. A hard, brief impulse excites more high-frequency energy; a longer, softer impact concentrates energy lower in the spectrum.[9]
- **Vehicle deformation:** Add a separate metal crush, flex, groan, or panel resonance immediately after the impact. This gives the listener evidence that the body is bending rather than merely being struck.
- **Structural resonance:** Let selected body resonances ring briefly after the transient. Real crash sound is not only the impact pulse; the vehicle structure responds according to its stiffness, shape, and excitation point.[9]
- **Glass and debris:** Use glass as a granular, high-frequency layer rather than the main body of the collision. It supplies sharp transients and many small events that distinguish the crash from a generic explosion.[1][2]
- **Plastic and interior components:** Add shorter snaps, rattles, and duller impacts for bumpers, trim, lamps, and cabin parts. These prevent the sound from reading as “all metal.”
- **Scraping:** Treat a scrape as a sustained, changing friction event with irregular catches, rattles, and pitch/resonance changes—not as a repeated impact. Published game-oriented guidance specifically recommends an initial contact, continuous metal friction, intermittent catches, and a release/settle phase.[7]
- **Aftermath:** Include loose debris, suspension or body settling, glass falling, fluid or air hiss, and environmental reflections. The tail establishes scale and location.[1][4]

## Frequency content over time

The strongest measured result is that **impact duration controls spectral balance**:

- A long, soft impact produces a lower-frequency response.
- A short, hard impact adds substantially more high-frequency content.
- Increasing impulse height without changing duration primarily raises spectral amplitude rather than changing the basic spectral distribution.[9]

This suggests a useful temporal contour:

1. **0–几十 milliseconds:** broadband transient, with low-frequency energy for mass and high-frequency attack for definition.
2. **Following tens to hundreds of milliseconds:** metal deformation, panel modes, and structural resonance; this is where “crush” and “weight” become legible.
3. **Later hundreds of milliseconds to seconds:** glass fragments, plastic debris, scraping, rattles, tire or roadway sounds, and settling.
4. **Final tail:** decaying resonance and environmental reverberation, usually quieter and less spectrally dense.

A forensic-visualization study analyzed real vehicle-crash recordings over an average two-second pre/post-impact window and separated energy into \(0\text{–}500\ \mathrm{Hz}\), \(500\text{–}2{,}000\ \mathrm{Hz}\), and \(2{,}000\text{–}22{,}050\ \mathrm{Hz}\) bands. Its reported average distribution was approximately **51% low**, **30% middle**, and **19% high frequency** energy.[2] That is a useful reference distribution, but not a universal mix target: microphone distance, vehicle type, impact geometry, surface, and recording chain strongly affect the result.

The same study reports that engine noise is concentrated more toward low frequencies, while metal-on-asphalt and fluid-hiss components contain more high-frequency energy.[2] Another vehicle-accident study found that skid-to-stop sounds had greater upper-frequency energy than passing or accelerating vehicle sounds, which tended to emphasize lower frequencies.[5]

## Relative loudness: what has actually been measured

There is **far less published agreement on fixed layer-to-layer mix ratios** than on spectral behavior. The available references support these conclusions:

- The combined crash is not necessarily dominated by the loudest individual component; metal tearing, glass, impact pressure, tire noise, and engine noise merge into a new composite event with its own spectrum.[2]
- Accident sound pressure level, duration, directivity, and spectrum vary with the specific circumstances of the crash.[5]
- The measured study above gives a **frequency-energy split** of roughly 51/30/19 across low/mid/high bands, but that is not the same as saying “the impact should be X dB louder than glass.”[2]
- A crash-sensing study notes that harder impacts can raise spectral amplitude while preserving the general distribution when stiffness and impulse duration remain comparable.[9]

Consequently, fixed prescriptions such as “make the metal 6 dB louder than glass” are not established physical laws. A more defensible game-mix approach is:

- Make the **impact transient** the perceptual anchor.
- Keep the **crush/deformation layer** close enough to the impact that it reads as its consequence, but not so loud that it masks the transient.
- Make **glass and debris clearly identifiable**, typically through transient density and high-frequency contrast rather than sheer level.
- Let **scraping and aftermath** occupy more duration than level; their function is continuity and scale.
- Preserve a low-frequency component for mass, but avoid using sub-bass alone as evidence of weight. The measured work indicates that most average crash energy can sit below 500 Hz, while the mid and high bands carry material identity and attack.[2]

## Practical synthesis for a game

A robust collision event might therefore be assembled as:

| Stage | Main layers | Function |
|---|---|---|
| Contact | Short metal/body impact, low-frequency thump | Establishes force and mass |
| Deformation | Metal crush, flex, frame or panel resonance | Communicates structural failure |
| Fragmentation | Glass, plastic, trim, small debris | Identifies materials and complexity |
| Continued motion | Scrape, tire friction, sliding bodywork | Shows that motion persists |
| Resolution | Loose debris, rattles, settling, environmental tail | Gives scale and a believable ending |

The key decision is to **match the sound’s time structure to the visible mechanics**. A parking-speed bump should have a compact contact and short settling event; a barrier scrape should be dominated by sustained friction; a hard crash should combine a short, spectrally broad impact with deformation and secondary debris.[7] The references support layering and spectral contrast, but they do not support one universal loudness hierarchy or one “correct” crash spectrum for every vehicle and viewpoint.

[1] How to Create the Perfect Crash Sound Effect in 2026 (https://sfxengine.com/blog/crash-sound-effect)
[2] Proceedings of Meetings on Acoustics (https://www.jsheld.com/uploads/Methodology-for-Physics-Based-Sound-Composition-in-Forensic-Visualization.pdf)
[3] Car Crash Sound Effects: Impact, Glass, Metal Crunch SFX (https://www.media.io/audio-effects/car-crash-sound-effects.html)
[4] Road Rage | Sound Effects Library | asoundeffect.com (https://www.asoundeffect.com/sound-library/road-rage/)
[5] Proceedings of Meetings on Acoustics (https://www.jsheld.com/uploads/Evaluation-of-Discrete-Vehicle-Accident-Sounds-for-use-in-Accident-Reconstruction.pdf)
[6] BOOM Library Launches ROAD RAGE Vehicle Crash And Damage ... (https://www.production-expert.com/production-expert-1/boom-library-launches-road-rage-vehicle-crash-and-damage-sound-effects-library)
[7] Car Crash Sound: Layers, Safe Foley, and Mix | Sonilo (https://sonilo.com/ai-music/car-crash-sound-guide)
[8] Glass Smash – Glass Breaking, Crashes and Debris Sound ... (https://www.asoundeffect.com/sound-library/glass-smash-glass-breaking-crashes-and-debris-sound-effects-bundle/)
[9] Crash Type Distinction Using Structure-Borne Sound ... (https://www-nrd.nhtsa.dot.gov/pdf/ESV/Proceedings/21/09-0230.pdf)
[10] plane crash sound effect, how to record a powerful crash? (https://sound.stackexchange.com/questions/11048/plane-crash-sound-effect-how-to-record-a-powerful-crash)
