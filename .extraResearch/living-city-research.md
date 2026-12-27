# How other games simulate their people (27 Dec 2026)

For the living city of the open world: how a resident chooses, how a life runs, how character and strain work, what makes systems feel connected, what drink does to a night, and how held objects are controlled. Asked by web search in neutral questions; a claim is under "Checked" only when its source was opened and the line found. The first four searches of the day were leading questions and are not used.

## Checked at the source

| Claim | Source |
|---|---|
| The Sims 4: "Sims don't plan in any way. They run an AI tick and choose something to do based on motives, traits, mood, and so on. We've experimented with planning, but it caused confusion because players didn't know why their sim was doing what they were doing." | David Graham's comment as quoted in the [EA forum](https://forums.ea.com/discussions/the-sims-4-general-discussion-en/qa-with-alleged-lead-ai-programmer-for-sims-4/292168) (the thread calls him the "alleged" lead AI programmer) |
| The Sims 4: visits and venues are "Situations" that hand out buffs, and a buff forbids or allows interactions; quitting a job and marrying are never done by a Sim on its own | same |
| Dwarf Fortress, four principles: do not overplan the model; break the system down into its elements; do not overcomplicate ("There's no reason to have 50 variables modeling one aspect of a game's behavior if they don't all have a meaningful impact on the game. Operate at the level of what the player sees or one layer below."); base it on the real world | Tarn Adams, [Game AI Pro 2, chapter 41](http://www.gameaipro.com/GameAIPro2/GameAIPro2_Chapter41_Simulation_Principles_from_Dwarf_Fortress.pdf) |
| RimWorld: a break is possible below 35 % mood, a major one below 4/7 and an extreme one below 1/7 of that; character moves the line from 17 % (iron-willed) to 50 % (volatile) | [RimWorld wiki](https://rimworldwiki.com/wiki/Mental_Break_Threshold) (players' documentation) |
| Alcohol: recovery in the first 3 hours of sleep fell by 9.3, 24.0 and 39.2 percentage points after low (mean 1.1 drinks of 12 g), moderate (2.9) and high (7.0) intake, each person against his own nights without; stronger in the young, alike for both sexes and for fit and unfit | Pietilä et al. 2018, 4,098 people, [PMC5878366](https://pmc.ncbi.nlm.nih.gov/articles/PMC5878366/) |
| Just Cause 4: calling off the reel-in (Ctrl) and releasing the tethers (X) are separate keys; on the Xbox pad B is "Melee attack / Cancel / Detach" on foot; the right mouse button hooks, Shift aims | [Magic Game World](https://www.magicgameworld.com/controls-for-just-cause-4/) (a fan site) |
| Input guideline: "A mechanism is available to cancel the action before completion", else "a simple mechanism to undo the action"; avoid having to press two buttons at once or to hold one for long; let players remap everything | [Xbox Accessibility Guideline 107](https://learn.microsoft.com/en-us/xbox/accessibility/xbox-accessibility-guidelines/107) |

## Leads, not checked

- The Sims: objects advertise what they satisfy, scores by need, a random pick among the best (several secondary sources agree).
- Oblivion's Radiant AI was cut back because people killed and jailed each other; Kingdom Come tracks every person's place while the player is away.
- Banished: no children without a home of one's own, and decades of life past the last child, make a town die out. Cities: Skylines 2: one player's city ended up with a third children.
- Dwarf Fortress: traits from 0 to 100 with most people in the middle band; a breakdown needs short-term and long-term stress together; chains of breakdowns ("tantrum spirals") are a known failure.
- GTA and Red Dead: population tables by area and hour, walkers made near the player; known from modders only.
- Heavy drinkers fall asleep faster and wake more in the second half of the night; memory, attention and speed are worse the next day (reviews found, not opened).

## What the open world takes from it

1. Residents keep choosing by need, character and distance, one step at a time; no long plans. Why somebody does something must be visible (the thoughts view).
2. Few extreme characters. Stress has a fast and a slow part, and only both together break somebody; one person's break must not set off the whole street.
3. A slider that changes nothing a player can see is left out.
4. A birth needs a home with room; the shares of children and of old people are watched over 60 game days.
5. One control calls off whatever is half done, apart from the one that cuts the ropes.
