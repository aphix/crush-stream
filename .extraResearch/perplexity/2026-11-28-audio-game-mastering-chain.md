> Question: The decision to settle: how the final stereo output of a real-time game should be mastered so it is neither flat, harsh nor fatiguing on headphones, laptop speakers and phones. How do game audio teams process the master output and the main sub-mixes, what loudness and dynamic-range targets do platform holders, standards bodies and studios publish for games, and what numbers do they give? Cite sources.

A good game master should be **stable and intelligible rather than maximally loud**: preserve meaningful contrast, control true peaks, avoid broadband “wall of sound” limiting, and verify the result on the actual playback devices. The clearest published baseline is Sony’s ASWG-R001 guidance: about **−23 LUFS integrated for home/console titles, ±2 LU tolerance, −1 dBTP maximum, and no more than 20 LU loudness range**; portable titles are specified at **−18 LUFS ±2 LU**.[1][2][3]

## Published targets

| Source or platform guidance | Integrated loudness | Peak / dynamics |
|---|---:|---|
| Sony / SCE home platforms | −23 LUFS, commonly reported as −24 LUFS nominal with ±2 LU tolerance | Maximum −1 dBTP; LRA maximum 20 LU[1][2][3] |
| Sony / SCE portable platforms | −18 LUFS ±2 LU | −1 dBTP maximum is reported for the SCE specification; portable LRA guidance is commonly around 15–20 LU[3][4] |
| EBU R128 reference | −23 LUFS integrated | Uses LRA as a program-dynamics measure; it is a reference framework rather than a complete game-mixing prescription[2] |
| Audiokinetic/Wwise implementation guidance | Console: −24 LUFS ±2 LU; portable: −18 LUFS ±2 LU | Maximum LRA 20 LU; follow the target platform’s delivery requirements[5] |

Sony’s figures are **average program loudness**, not a requirement that every explosion, weapon, or music stem sit at the same level. The intent is to make different games broadly comparable while allowing their internal dynamics to differ.[3][6]

## How to process the final output

### 1. Establish the mix before mastering

Process the major submixes—dialogue, music, ambience, sound effects, UI, and cinematics—so that the master is not forced to repair poor balance.

- **Dialogue:** Keep speech intelligible and reasonably consistent across gameplay, cinematics, and radio/communications effects. Use clip gain or dialogue automation first; use moderate compression only for consistency.
- **Sound effects:** Control unusually sharp transients at the asset or bus level. A limiter on the final master should not be responsible for every gunshot, impact, or explosion.
- **Music:** Duck music from dialogue and important gameplay cues with sidechain compression or authored attenuation. Avoid making the music bus permanently dense just to compete with effects.
- **Ambience:** Keep environmental beds below dialogue and critical feedback, with enough variation that the world does not become a constant broadband noise floor.
- **UI and alerts:** Give essential cues a controlled presence in the midrange, but avoid high-frequency spikes that become painful on headphones and small speakers.
- **Cinematics:** Measure cinematic and gameplay material together where practical; a cinematic that is several LU louder than gameplay will make the overall title feel inconsistent even if each scene sounds good alone.

A practical bus hierarchy is:

```text
Master
├── Dialogue
├── Music
├── SFX
│   ├── Weapons
│   ├── Impacts
│   ├── Foley
│   └── Ambience
├── UI
└── Cinematic / VO processing
```

The exact routing is less important than ensuring that every path reaches the same metering and peak-control policy.

### 2. Use bus compression for cohesion, not loudness

A master bus compressor can help the mix feel unified, but it should normally work gently:

- Ratio around **1.2:1–2:1**
- Attack long enough to retain impact transients
- Release timed to avoid audible pumping or modulation
- Usually only **1–3 dB of gain reduction** on loud passages

If the compressor is reducing 6–10 dB throughout action scenes, the submixes are probably too hot, the arrangement is too dense, or the loudest assets need individual treatment. The result may measure acceptably in LUFS yet sound flat and fatiguing.

### 3. Use limiting as a safety stage

Place a true-peak limiter last, after any loudness metering and final EQ:

- Set the ceiling around **−1 dBTP**, matching the Sony/SCE published maximum.[1][2][3]
- Use oversampling or a true-peak limiter; an ordinary sample-peak limiter can miss inter-sample peaks after conversion or playback processing.
- Reduce gain until the limiter catches only exceptional peaks, rather than continuously flattening the master.
- Check limiter behavior during explosions, stacked combat, menu transitions, and simultaneous dialogue/music/action.

A limiter can prevent clipping, but it cannot make a harsh mix pleasant. If the master is aggressive, first investigate excessive 2–5 kHz energy, uncontrolled 6–10 kHz transients, low-frequency buildup, and overly dense submixes.

## Loudness and dynamic-range workflow

Measure the **interactive title in representative gameplay**, not only a bounced trailer or a short loud scene. Because game content changes according to player behavior, collect multiple passes:

- Quiet exploration
- Normal traversal and combat
- High-density combat
- Dialogue-heavy scenes
- Menus and loading screens
- Cinematics
- Accessibility or alternate-mix modes

Use integrated loudness for the overall target, short-term loudness to locate problematic sections, momentary loudness to inspect transitions, true peak for clipping risk, and LRA to understand the title’s broad dynamic behavior. Wwise describes LRA as a statistical measure that can help determine whether dynamic compression is needed for a distribution or listening environment.[2]

The most useful interpretation is:

- **Integrated loudness too high:** reduce the master or rebalance buses.
- **Integrated loudness correct but LRA too small:** the mix may be over-compressed and fatiguing.
- **LRA too large:** quiet dialogue or ambience may disappear on phones, laptops, or in noisy rooms.
- **True peak over −1 dBTP:** lower peaks or revise limiting.
- **Large differences between scenes:** automate or normalize buses/scenes rather than crushing the whole title.

Sony’s published maximum of **20 LU LRA** is a ceiling-oriented delivery guideline, not a reason to force every game to exactly 20 LU.[1][3] A dialogue-led game may naturally have less range; an orchestral exploration game may need more. The goal is an intentional range that survives the target playback conditions.

## Making the mix translate to headphones, phones, and laptops

### Headphones

Headphones expose harshness, stereo imbalance, excessive sub-bass, and ear-fatiguing treble.

- Check mono compatibility and center stability.
- Avoid relying on extreme stereo width for critical effects or dialogue.
- Inspect the 2–5 kHz region for accumulated presence energy.
- Control sharp high-frequency transients rather than simply shelving all treble down.
- Do not use excessive sub-bass as a substitute for impact; many headphones reproduce it strongly and can cause fatigue.

### Laptop speakers and phones

Small speakers remove deep bass and often emphasize upper-midrange content. Translation therefore depends on **harmonic audibility**, not merely more bass.

- Ensure dialogue and gameplay-critical cues have useful energy in the midrange.
- Test whether bass-dependent effects remain recognizable when the fundamental disappears.
- Avoid making the 1–4 kHz region continuously dense; that range is where small-speaker intelligibility and fatigue often collide.
- Check that UI and warning sounds remain distinct without becoming piercing.
- Test at low playback volume, because a mix that works only when loud is usually poorly balanced.

Use device checks as diagnostic references, not as separate masters unless the platform explicitly requires them. If headphones sound harsh but the phone sounds dull, revise the source balance and transient control before applying broad master EQ.

## Recommended practical starting point

For a conventional console game:

1. Mix submixes for intelligibility and contrast before inserting master processing.
2. Aim for approximately **−23 to −24 LUFS integrated**, allowing the published **±2 LU** tolerance.[1][2][5]
3. Keep the final true peak at or below **−1 dBTP**.[1][2][3]
4. Treat **20 LU LRA as an upper delivery limit**, not a target to maximize.[1][3]
5. Use gentle master compression, typically no more than a few decibels of gain reduction.
6. Use a true-peak limiter only for occasional peak control.
7. Measure representative interactive sessions, not just authored linear content.
8. Compare headphones, laptop speakers, phone speakers, mono, and quiet playback levels.
9. Apply separate authored attenuation or accessibility controls for dialogue, music, effects, and dynamic-range reduction rather than making the default master permanently over-compressed.

For portable/mobile delivery, the Sony-associated figure is approximately **−18 LUFS integrated ±2 LU**, reflecting the different listening and platform context.[2][3] The safest final specification remains the one supplied by the actual platform holder or publisher, because platform requirements can change and may distinguish console, PC, mobile, streaming, and cinematic deliverables.

[1] A NEW APPROACH AND GUIDLINE FOR LOUDNESS IN GAME AUDIO (https://his.diva-portal.org/smash/get/diva2:1790653/FULLTEXT01.pdf)
[2] Monitoring the signal level (https://www.audiokinetic.com/library/2026.1.4_9341/?source=Help&id=monitoring_signal_level)
[3] Game Loudness Standards and LUFS Compliance Statistics (2026 ... (https://voxbooster.com/blog/game-loudness-lufs-compliance-statistics-2026/)
[4] Loudness in Interactive Sound at Sony (https://randycoppinger.com/2013/10/18/loudness-in-interactive-sound-at-sony/)
[5] AVERAGE LOUDNESS AND PEAK LEVELS (http://gameaudiopodcast.com/ASWG-R001.pdf)
[6] Guide:Balancing a Game's Loudness - VNDev Wiki (https://vndev.wiki/Guide:Balancing_a_Game's_Loudness)
[7] Figuring out: Measuring Loudness - Javier Zúmer - Game Audio (https://javierzumer.com/blog/2018/12/24/figuring-out-measuring-loudness)
[8] Loudness and metering in game audio (https://ansoaudio.com/2016/07/27/loudness-and-metering-in-game-audio/)
[9] Part 1: Approaching Audio Mastering in Your Game | Audiokinetic Blog (https://www.audiokinetic.com/en/blog/mastering-a-game-with-wwise-part1/)
[10] Video Games and Loudness Standards: Interview with Sony's Garry Taylor (https://designingsound.org/2012/07/30/video-games-and-loudness-standards-interview-with-sonys-garry-taylor/)
