> Question: A real-time 3D car racing and crashing game plays vehicle engines, collision sounds, tyre sounds, environmental ambience, interface sounds and music at the same time. The decision to settle: how loud each of these should be relative to the others in the final mix. What relative levels between sound categories do shipped games and published game-audio mixing guidance use, in dB or LUFS? What has actually been measured or published by developers and audio directors? Cite sources.

There is **no broadly published, authoritative “engine = X dB, tyres = Y dB” standard** for shipped racing games. Public guidance generally specifies the **final program loudness and peak ceiling**, while category-to-category balance is handled as a creative, interactive mix rather than fixed LUFS values.

## What is published

- The IESD/Game Audio Network Guild recommendation for a console title is approximately **−23 LUFS integrated**, with a tolerance of ±2 LU, and a **true peak no higher than −1 dBTP**.[6]
- Other summaries of the Sony/console guidance give a target around **−24 LUFS**, again with true peak below approximately −1 dBTP.[3][9]
- A published academic/game-audio proposal describes Sony’s target as **−23 LUFS**, with an allowable range of **−25 to −20 LUFS**.[5]
- One proposed category-oriented reference gives **sound effects at −23 LUFS ±3 LU**, but places music substantially lower: approximately **−29 LUFS ±9 LU** for combat and **−35 LUFS ±9 LU** for exploration.[5] These are proposed reference values, not evidence that racing games universally ship at those levels.
- For mobile/portable products, commonly cited guidance is louder—roughly **−18 to −16 LUFS**, reflecting noisier listening environments.[1][3][7][9]

LUFS is useful for a complete mix, music, dialogue, or long ambience beds, but it is a poor standalone specification for individual short events such as crashes, tyre squeals, gear shifts, and UI clicks. Their perceived loudness depends heavily on duration, spectrum, dynamics, masking, listener position, and gameplay state.[1][2]

## Practical relative hierarchy for a racing/crashing mix

A defensible starting hierarchy, expressed as **relative bus offsets rather than absolute LUFS requirements**, is:

| Category | Typical role in the hierarchy | Practical starting point |
|---|---|---:|
| Engine / primary vehicle feedback | Dominant continuous gameplay layer | 0 dB reference |
| Collision and major crash events | Briefly overtake engine | +3 to +8 dB over engine during the event |
| Tyres | Clearly audible control feedback, usually below engine except during slides | −3 to −8 dB |
| Music | Present but subordinate during racing | −6 to −12 dB below the active gameplay/SFX reference |
| Environmental ambience | Establishes place without competing with driving feedback | −12 to −24 dB |
| UI sounds | Audible over gameplay, but normally brief and not startling | Around engine level for important confirmations; −3 to −10 dB for minor UI |
| Minor impacts, debris, distant traffic | Detail and texture | −6 to −15 dB below major vehicle feedback |

These offsets are **engineering starting points, not published industry measurements**. The public material supports the general hierarchy—gameplay feedback above music, music above ambience—but does not provide a validated universal table for racing categories.[8]

## What “shipped-game” evidence actually supports

The strongest public evidence is usually at the **master-output level**, not the individual-bus level:

- Console/PC games are commonly aimed near **−23 or −24 LUFS integrated**, with true peak around **−1 dBTP**.[3][5][6][9]
- Published guidance recommends separate controls for music, SFX, ambience, UI, and voice rather than forcing every asset to one loudness value.[3][7]
- A Crytek audio director is reported as having had good results around **−23 LUFS**, which aligns with the wider console guidance.[3][9]
- A proposed mix hierarchy places dialogue first, gameplay-feedback sounds next, then music, then ambience; for a racing game without dialogue, that maps naturally to **critical vehicle feedback → major crash events → music → ambience**, with UI inserted according to its gameplay importance.[8]

## Recommended implementation target

For a console/PC racing game, a reasonable measurable specification would be:

- **Master:** −23 to −24 LUFS integrated over a representative race, with true peak ≤ −1 dBTP.[3][5][6][9]
- **Engine:** set as the continuous reference layer; make it intelligible at normal gameplay camera distance.
- **Crash events:** allow controlled short-term overs relative to the engine, but use limiting, ducking, or event prioritisation so repeated crashes do not make the master mix excessively loud.
- **Tyres:** automate upward during loss of grip, braking, or cornering; do not assign one fixed level for all tyre states.
- **Music:** normally duck it beneath engine, tyre, and collision feedback; the published examples place gameplay music materially below sound effects.[5]
- **Ambience:** keep it low enough that it fills pauses and supports location without masking tyre or engine information.
- **UI:** give important feedback priority through brief ducking or bus emphasis rather than making the entire UI bus permanently loud.
- **Measure:** use integrated LUFS for the complete mix and long-form stems, short-term/momentary loudness for gameplay sections, true peak for safety, and listening tests for individual transient events.

Thus, the published evidence supports a **master target around −23/−24 LUFS and a gameplay-first hierarchy**, but not a credible universal claim such as “engines ship at −6 LUFS and tyres at −12 LUFS.” Any such category numbers should be documented as the project’s own mix decisions, measured over defined gameplay windows and playback conditions—not as an industry standard.

[1] Game Dev: Audio Design & Implementation | Andrews Notebook (https://andrewaltimit.github.io/Documentation/docs/gamedev/audio-design.html)
[2] Game Loudness Target? Pick One LUFS Value and Match Every Track (https://bgm.cotorano.com/blog/loudness-target-web-mobile-games-lufs/)
[3] Guide:Balancing a Game's Loudness - VNDev Wiki (https://vndev.wiki/Guide:Balancing_a_Game's_Loudness)
[4] Racing & Driving SFX - 30 Engine, Tyre and Race Event Sounds by Outta This World Audio (https://moneywithjjcom.itch.io/racing-driving)
[5] A NEW APPROACH AND GUIDLINE FOR LOUDNESS IN GAME AUDIO (https://his.diva-portal.org/smash/get/diva2:1790653/FULLTEXT01.pdf)
[6] IESD Mix Ref Levels v02 THDraft (https://www.audiogang.org/wp-content/uploads/2013/08/IESD-Mix-Ref-Levels-v02.pdf)
[7] audio-design · gamedev-skills/awesome-gamedev-agent-skills (https://skillhub.build/gamedev-skills/awesome-gamedev-agent-skills/audio-design/)
[8] Skill2Env/SkillHub/skills/game-audio-director/SKILL.md at main (https://github.com/NVlabs/Skill2Env/blob/main/SkillHub/skills/game-audio-director/SKILL.md)
[9] Balancing a Game's Loudness (https://vndev.wiki/index.php?title=Guide:Balancing_a_Game's_Loudness)
[10] Practical audio for games: fast workflow guide | Krotos Studio (https://krotos.studio/blog/audio-for-games)
