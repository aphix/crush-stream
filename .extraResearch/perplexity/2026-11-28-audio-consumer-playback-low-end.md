> Question: A browser game is played on headphones, earbuds, laptop speakers, phone speakers, desktop speakers and systems with subwoofers. The decision to settle: what the game's lowest sounds should contain so that they are heard and felt on each of these. What has been measured about what each kind of device reproduces at the bottom of its range, in Hz and dB, and what do published audio-engineering sources say about low-frequency content for such playback? Cite sources.

There is **no single measured “bottom frequency and dB” for an entire device category**. The result depends on the model, enclosure, seal, playback level, DSP, measurement position, and definition of “reproduces” (for example, audible output versus output within \(-3\) dB). The published figures below are therefore useful **engineering ranges**, not guarantees.

## Practical low-frequency ranges

| Playback system | Typical useful low-end range | What that means |
|---|---:|---|
| Over-ear headphones | About 20–40 Hz for good models | A good sealed headphone can approach the nominal lower limit of human hearing, around 20 Hz; cheaper or open models may lose level higher up.[1][6] |
| Earbuds | About 40–80 Hz for many consumer models; roughly 20–40 Hz with an excellent seal | Ear-canal coupling and the eartip seal dominate bass. Published test guidance says many consumer earbuds begin rolling off below about 60–80 Hz.[2] |
| Laptop/tablet speakers | About 100–200 Hz | Small drivers and cabinets generally cannot produce strong sub-bass; another published range gives approximately 90–150 Hz for the roll-off region.[3][5] |
| Phone speakers | About 150–300 Hz | Very small drivers typically lose bass sharply below this region.[3][5] |
| Compact desktop/bookshelf speakers | About 40–80 Hz | Compact 2.0 systems often roll off around 50–80 Hz, while larger bookshelf speakers may reach roughly 40–60 Hz.[3][5] |
| Desktop 2.1 system with subwoofer | About 30–40 Hz for a typical subwoofer | The satellite speakers normally hand off bass near the crossover, often around 80 Hz; the subwoofer supplies the lower octave.[5][7] |
| Dedicated subwoofer | About 20–30 Hz, sometimes lower | This is the only category in the list routinely designed for strong output near the bottom of the audible range.[3][8] |

These sources generally report **frequency limits or roll-off points, not absolute acoustic levels in dB**. A frequency-response measurement plots sound-pressure level against frequency, but the dB result must be tied to a reference—such as dB SPL at a specified distance, electrical input, or relative level at 1 kHz—to be comparable across devices.[4][6][10] Consequently, claims such as “a phone reproduces 40 Hz at 70 dB” are not meaningful without the exact phone, test signal, volume setting, measurement location, and distortion limit.

## What to put in the game

For a sound that must survive all listed systems:

- Put the **recognition-critical part** of the sound above roughly **150–200 Hz**. Phones and many laptops may not reproduce much below that range.[3][5]
- Use **80–150 Hz** for audible body, thump, and weight on small speakers. This will also be available on ordinary desktop speakers and most headphones.
- Use **40–80 Hz** for additional bass impact on headphones, earbuds with a good seal, desktop speakers, and subwoofer systems—but do not make it the only cue.[1][2][3]
- Reserve **20–40 Hz** for optional rumble and physical impact. It can be powerful on a subwoofer or capable headphones but will largely disappear on phones and laptops.[3][8]
- Duplicate important low-frequency effects with **harmonics or distortion components** above the fundamental. For example, a 40-Hz rumble can retain audible character through energy at 80, 120, 160, and 200 Hz. This is not “making 40 Hz play” on a phone; it is providing a perceptual cue that survives bass roll-off.
- Keep a full-range version for systems with subwoofers, but apply a high-pass or reduced-bass version for small-device targets when the game can identify the output class.

## dB and level-setting

The safest cross-device specification is not an absolute low-frequency dB target but a **relative spectral target**:

1. Establish the main audible event in the midrange.
2. Add low-frequency energy beneath it without allowing the bass to dominate or clip.
3. Ensure that the event remains identifiable after filtering at approximately 150–200 Hz.
4. Test at several playback loudnesses, because a tone that is audible at one level may vanish at another.

A practical acceptance test is to low-pass or high-pass simulate each endpoint: verify the effect on a phone-like response ending near 150–300 Hz, a laptop-like response near 100–200 Hz, a desktop response near 40–80 Hz, and a subwoofer response near 20–30 Hz.[3][5][8] Headphone and earbud tests should also include poor seal conditions, since the seal can move the effective bass limit substantially.[1][2]

Audio-engineering guidance supports managing bass rather than assuming every speaker can reproduce every channel’s low-frequency content: low-frequency material can be summed and redirected to a subwoofer, while smaller speakers are treated as unable to handle the deepest bass.[7] For a browser game with unpredictable hardware, the robust settlement is therefore:

> **Make the effect intelligible above 150–200 Hz, add useful weight from 60–150 Hz, and treat 20–60 Hz as enhancement rather than required information.**

That design will be heard on phones and laptops, retain punch on ordinary speakers and headphones, and still provide subwoofer users with deeper physical rumble.

[1] The Ultimate Headphones (and Earphones) Test (https://www.audiocheck.net/soundtests_headphones.php)
[2] ultimatepctools.com · tools · headphone-testHeadphone Bass Test — Low Frequency Audio Check (https://ultimatepctools.com/tools/headphone-test/bass/)
[3] Bass Test – Check How Low Your Speakers Go (10–200 Hz) (https://soundtester.dev/bass-test/)
[4] How We Use Frequency Response to Find the Best Sound - GearLab (https://www.techgearlab.com/expert-advice/how-we-use-frequency-response-to-find-the-best-sound)
[5] Speaker Test: Stereo, Subwoofer & Noise — eDPI Calculator (https://edpi-calculator.org/tools/speaker-test)
[6] Measurements and Frequency Response in Headphones (https://headphones.com/pages/measurements-and-frequency-response)
[7] The need for Bass Management (done right) - mehlau.net (https://mehlau.net/audio/bass-management/)
[8] Bass Extension Test — Find Your Speaker's Low-Frequency Limit |... (https://frequencydetector.com/bass-extension-test/)
[9] Earbuds (https://squig.link/earbuds/)
[10] How We Created Our House Curve - GearLab (https://www.techgearlab.com/expert-advice/how-we-created-our-house-curve)
