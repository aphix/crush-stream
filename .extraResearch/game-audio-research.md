# Game audio: what shipped games do, what is measured, and what it means here

Owner (2026-11-27): the engine should be way beefier, hit sounds are too sparse, there is no environmental background ambience, and "60 %+ of any video
is audio". Asked for deep research first, including the bands of each material pair (metal on metal, metal on sand, rubber on sand and so on). Six
Perplexity answers (`perplexity/2026-11-27-audio-*.md`) were the leads; every claim used below was checked against its cited source.

## Verified

- **BeamNG's scrape system** (beamng.com, "Scrape Audio System - Behind the Scenes"): "The size and material of the scraping object, surface type, scrape
  force, speed, distance and environment (e.g. in a tunnel or open field) are all modulating the scrape sound in real-time", and "Although both made out of
  metal, a muffler scraped against asphalt sounded very different from a wheel rim scraped against asphalt."
- **Red Faction: Guerrilla** (designingsound.org, Audio Implementation Greats #6): physics outputs "a tremendous amount of data ... object to object
  collisions, velocity, mass, material type all being calculated at runtime", which audio has to sort and sift.
- **Teardown** (tonalitet.com): "7 materials in the game engine – wood, metal, glass, plastic, masonry, foliage and dirt", hit and break sounds in "three
  different sizes", looping squeaks for metal and wood joints, and "around 40 vehicles ... most of them have a unique set of sounds".
- **Forza** (designingsound.org, Project CARS / Forza 5 / REV): "hundreds of physics based parameters to drive the audio system ... including RPM
  (independently for engine, turbo, supercharger, transmission etc.), throttle position, engine load, torque, boost pressure, clutch position, gear
  selection"; REV's model has "a gearbox model, a virtual clutch and a layered load/offload mixing system".
- **Dirt 5** (Turtle Beach interview with Codemasters' audio director): recordings cover "transmission/drivetrain whine, gear clunks, differential clatter,
  facets of forced induction such as turbo dump valve blow-offs, wastegate chatter, supercharger discharge whistle"; a run-plan of "on and offload single gear
  sweeps through complete RPM ... steady loads across RPM bands ... launches and static revs and throttle blips"; environmental audio of "multi-terrain
  rolling surfaces, wheel kick-up & particulate, skids, multi-surface/material collisions & impacts, props, crowds, weather and ambient".
- **Engine perspectives** (BOOM Library, Mike Caviezel's car-engine primer): separate Exhaust ("the primary character of a car's sound"), Engine and
  Interior perspectives; an on-throttle sound "NOT present when you're off throttle"; "Throttle is Everything: On-Load VS Off-Load".
- **Time of day** (CRYENGINE docs, Wwise & Time of Day): the engine "sends the Time of Day value (in 24hr format) to the audio system" through an RTPC
  "named as time_of_day", used to crossfade day and night ambience.
- **Web Audio budget**: Chrome's Audio Worklet design-pattern post: "the timing budget for the stable audio stream is quite demanding: it is only 3ms";
  nodes process "128 frames at a time". Paul Adenot's Gecko notes: biquads are "relatively cheap (five multiplication and four additions per sample)", the
  ConvolverNode is the expensive one.
- **Freesound licences** (freesound.org FAQ): each file carries its own licence: CC0, CC BY 4.0 or CC BY-NC 4.0; NC files can't go in a game that earns
  money.

## Not verified

- **Per-material-pair bands, attack/decay and levels** (steel on concrete, rubber on sand, glass, hay ...): the answer itself says "there is no single
  published dataset"; its whole table is "engineering ranges for sound design, not universal material constants", with no source per row. Only tyre-road
  noise is measured in the literature it cites, and those two reports could not be read here (CDOT's PDF returned 26 bytes; the MnROAD PDF's text could not
  be extracted). So this game must measure its own: render or record each pair and read the bands off an FFT.
- Dirt 5's "ambisonic base ambience by region with local emitters": NOT IN SOURCE (the interview mentions an ambisonic mic in the cabin only).
- Inertial Drift's per-wheel surface synthesis (Dolby developer blog): SOURCE UNREACHABLE (the host did not resolve).
- Sonniss GDC bundles and Mixkit licences: no licence page was returned; not verified.

## What it means here

The common design across every verified source: physics data (which two materials, how hard, how fast, where, which part) drives a small vocabulary of
layered sounds; scrapes are continuous and modulated by force and speed; engines blend on-load and off-load layers with separate exhaust, engine and
interior perspectives and react to every throttle change; ambience is a bed per place plus local emitters, crossfaded by the game clock. Today this game
passes only an impulse to `GameAudio.impact` (`engine-core.ts:815`): no material pair, position, part or scrape state reaches the audio.
