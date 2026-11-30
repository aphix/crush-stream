# Game audio round 3: wind with motion, circuit ambience, tyre-road noise, breaking glass

Four questions from the owner's 2026-11-29 listening pass: wind noise against the listener's motion; what belongs at a race
circuit between passes; what a tyre rolling on a road sounds like; the stages of a breaking pane. This replaces Main's earlier
summary and the Perplexity answers `2026-11-29-audio-round3-{glass-breaking-stages,race-circuit-ambience,wind-noise-moving-listener}.md`
(not copied: model prose is a lead, not a fact). Every claim below was read at its source on 2026-11-29. Dropped: what could
not be read there, listed last.

## Wind

- Heitbrink and Cable, *Design of a Driving Simulation Sound Engine*, NADS, DSC 2007 North America
  (<http://www.nads-sc.uiowa.edu/bio_pub_pdf/Heitbrink_&_Cable_-_Design_of_a_driving_simulation_sound_engine.pdf>), section 2.4:
  in-car wind is "a white noise generator and applied a low-pass filter with at around 600Hz with the Q value set at 1"; the
  cutoff rises "gradually" with speed "up to a maximum of about 700Hz"; "a random value between -50 to 50 is added to the
  low-pass filter at the rate of 120 Hz" to simulate turbulence and harshness; "the amplitude of the wind sound is increased
  at an exponential rate with the speed", citing Peric et al.: in-car wind "generally increase by about 4db per 20 km/hr",
  about 73 dB(A) at 120 km/h. The same paper models each tyre as one source with road samples recorded at 30 and 60 mph
  cross-faded by speed, and tyre squeal as "the tire slip percentage ... on a tire slip versus amplitude graph. No frequency
  shift is performed". A passing car's wind uses the relative speed between the vehicles.
- Riegel, *Wind Noise: A Dominant Source for In-Cabin Noise*, CFA/DAGA 2004
  (<https://pub.dega-akustik.de/DAGA_1999-2008/data/articles/001749.pdf>): "Already at medium speeds wind noise is the most
  important sound source for interior noise at frequencies above 2 kHz, independent of road surface and engine speed"; at
  50 km/h wind contributes little; at 90 km/h "over 2000 Hz wind noise is 5 dB higher than engine noise which can be heard by
  passengers as a high frequency static noise"; at 160 km/h wind is the loudest source over the whole range (except one
  160 Hz band); on concrete rolling noise stays dominant even at high speed.

Used for: wind rises steeply with speed, brighter with it, with a small random flutter of the cutoff; it is a low-passed noise,
not a tone. That the chase camera should take its wind from its own velocity through the air is design reasoning from these
(relative speed is what the simulator uses), not a published practice.

## Tyre on a road

- Hablovicova, Markova and Krivanek, *Influence of velocity on the frequency spectra of SMA 11 road surface measured by CPX
  method*, Forum Acusticum 2025 (<https://dael.euracoustics.org/confs/fa2025/data/articles/000474.pdf>): close-proximity
  level of the two mandatory microphones 83.4 dB(A) at 30 km/h, 99.0 at 80, 106.1 at 130 (about +15 dB then +7 dB); "noise
  level increases logarithmically up to 1 kHz and then decreases"; "Noise below 1000 Hz is caused by impact mechanisms";
  the decrease from 1 kHz onward is attributed to radial vibrations. Tyre/road noise prevails from about 40 km/h in
  combustion cars (20 km/h electric) up to about 160 km/h.

Used for: a broadband roar that peaks near 1 kHz, loud and rising with speed but flattening (the Heitbrink tyre model above:
one source a tyre, cross-faded by speed, squeal from slip with no pitch shift).

## Race circuit ambience

- The Race, *F1 24: how the sounds are recorded* (<https://www.the-race.com/gaming/f1-24-how-sounds-are-recorded/>): the grid,
  garage and red-flag crowd and garage sound was "recorded by the Codemasters audio team at various locations including
  Bahrain, Silverstone, and Zandvoort"; sound is tied to the physics ("if a car is accelerating, idling, decelerating or
  crashing the game knows which specific audio to play, at a specific tone and pitch"), with Wwise mapping RPM and, for
  tyres, "the wheel-slip ratio or the wheel rotation speed"; tyre squeals are recorded in separate sessions.
- MCV/Develop, *Dolby Atmos hits the racetrack in F1 2020* (<https://mcvuk.com/development-news/dolby-atmos-hits-the-racetrack-in-f1-2020/>),
  Lars Hammer: "the grandstands are always above the actual track level, so it makes sense to heighten the position of the
  crowd sounds"; helicopters, planes and fireworks play above and around the player.
- Sound Devices, *Codemasters F1 Audio Team* (<https://www.sounddevices.com/codemasters-f1-audio-team/>): onboard
  recordings during test laps, externals on race day with boom poles.
- Turtle Beach, *Codemasters DiRT 5 Interview Part 2* (<https://www.turtlebeach.com/blog/codemasters-dirt-5-interview-part-2-capturing-the-revs-and-the-roars>):
  "the environmental audio; the sounds of the car interacting with multi-terrain rolling surfaces, wheel kick-up & particulate,
  skids, multi-surface/material collisions & impacts, props, crowds, weather and ambient environmental sounds", each with
  bespoke recording sessions.
- Goodwin, *Codemasters softography* (<https://simon.mooli.org.uk/AF/article/codies.html>), F1 2010: a reflection system
  "which models the intricate echos and pass-by sounds as cars and listeners move around the circuit"; F1 2011 added
  paddock and garage ambiences as Ambisonic soundfields.

Used for: no source describes a water or wind bed at a circuit. What is published is recorded crowd, pit and garage activity,
weather, props and distant cars, placed above the track for grandstand crowds. A circuit bed is crowd, pit and weather;
no waterfall-like white noise unless water is drawn there.

## Glass breaking over time

- US patent 5,117,220, *Glass breakage detector* (<https://patents.google.com/patent/US5117220A/en>), detailed description: the
  profile is two events separated in time. The impact's vibration, "approximately 50-100 milliseconds after impact, appears
  primarily as a damped low frequency waveform having a frequency of approximately 200 Hz" and lasts about 500 ms
  (t0 to t2); when the pane is deflected past its breaking point it shatters and emits "a high frequency sound ... typically
  in the 3 to 7 KHz frequency range" (its second channel looks at 5-7 kHz), "also for approximately 500 milliseconds, but has
  an energy level which is lower than the vibrational components"; the vibration channel passes 100-400 Hz.

Used for: a damped thud near 200 Hz first, then a quieter 3-7 kHz shatter of about half a second. This is one detector
patent's idealised profile, not a measured library of panes: pane size, thickness, laminate and room change it.

## Not kept (could not be read at the cited source, or no source)

- That aerodynamic noise scales as U^5 to U^8 and its frequency as U/L (textbook aeroacoustics, no source opened).
- The cabin-wind figures attributed to the SAE paper (800-5000 Hz above 100 km/h, over three-fifths of energy), the NATO
  wind-tunnel notes (350-900 Hz at 70 km/h) and the ScienceDirect wind-turbulence paper (nothing above 17 kHz at 120 km/h).
- That a pane's fragment tail lasts 1-2 s, and the glass answer's PubMed, Cornell and EDN citations (not opened).
- Forza's "ray-traced audio" and VI-SimSound's real-time wind (product pages, not opened).
- The two Perplexity answers' prose beyond the quotes above.
- The tyre-road answer (`2026-11-29-audio-round3-tyre-road-noise.md`, untracked, not among the files named for this
  consolidation): only the Forum Acusticum paper above, which Main's summary also cited, was read; the other sources
  that answer lists were not.
