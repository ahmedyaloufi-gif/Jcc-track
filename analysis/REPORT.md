# JCC Karting track: video and layout analysis

How the replica in `index.html` was derived. **The onboard footage is the authority.** The layout sketch is not to scale, so it was used only as a starting shape (corner order and topology), and every check was then made against the videos. Everything here can be re-run with the scripts in this folder.

![Generated track map](track_map.png)

## Sources

| Source | What it gave us |
|---|---|
| Official layout outline (`data/official_layout.png`) | The exact shape. It was traced row by row into 110 centreline points (`layout_trace.py`). |
| Onboard 1: night, 360 cam, **1:05.915 fastest lap** (66 s, full lap) | Driving direction, start/finish position, turn timing, bumps, kerbs, walls, markings |
| Onboard 2: night, 360 cam, traffic (35 s) | The same corners seen again, plus the yellow paint and tyre walls |
| Onboard 3: daylight, behind-the-kart view, **competitive mini kart** (34 s, T15 → T8) | Clear daylight look at barriers, kerbs, grid boxes, palms and the skyline. It confirmed the T1–T8 order. Its timing was **not** used for scale, because a mini kart is slower than the rental kart in onboard 1. |
| Onboard 4: night, camera **fixed to the kart**, IAME X30 30 hp (58 s, one full lap ≈ 57.4 s) | Absolute heading (no 360 reframing), a MyChron dash with readable speeds, and a second independent lap for checking timing |

## Method

1. **Frame-by-frame yaw.** For every frame (30 fps) the horizontal optical flow of the horizon band (light poles, walls, skyline) is measured (`extract_yaw.py`, Lucas–Kanade, median of about 200 features). Integrated, this gives the kart's turning: + is left, − is right.
2. **Direction.** The yaw signal was correlated against a simulated lap of the traced layout in both directions (`align_video.py`). Anticlockwise gives **r = 0.84**; clockwise gives r = 0.63. The IAME track database also lists the circuit as anticlockwise.
3. **Start/finish.** The best alignment puts the start of the lap video about 48 m before T1, on the top straight. That is where the timing line sits in the replica (s = 0).
4. **Scale (from the footage).** The X30's dash shows about 98 km/h at the end of the main straight and 80–88 km/h on the bottom straight. Integrating dash speed between corner apexes (`footage_scale.py`) gives 186 m from T15 to T1 and 148 m from T2 to T3. That makes the lap **1,115 m**, which the model now uses. Earlier cross-check: the outline has no scale bar. A quasi-steady lap sim of a 390cc rental kart (`lapsim.py`: 23 m/s top speed, 1.35 g lateral, 1.0 g braking) laps a 1.0 km version in about 65 s. That matches 1:05.915 with generic rental-kart grip, so it is a lower bound. One published figure (IAME) says 1,200 m. The footage value sits between the two; treat it as **±7 %** (dash readings ±3 km/h, apex timing ±0.2 s). To change it, set `TARGET_LENGTH` in `build_track.py` and everything rebuilds.
5. **Bumps.** Spikes in high-passed vertical image motion (camera pitch jolts) are mapped to lap distance (`bumps.py`). Every spike above 3 MADs lines up with a kerb or a corner entry. The first 5 s are excluded because of the animated text overlay. Conclusion: the surface is **flat** (reclaimed Corniche land, no visible elevation change). The jolts come from kerb strikes and a few small ridges of 1–2 cm, which are modelled as bumps.

## Does the shape match the footage?

- **Corner spacing (`timing_check.py`).** Each onboard lap was played against the model. Every corner falls within **±0.25 s** of where the model puts it, in both full laps: the rental 360-cam lap (r = 0.73 on raw yaw rate) and the X30 fixed-camera lap (r = 0.70). That is a few metres per section. A wrong straight length or a missing corner would show up as a growing timing drift.
- **Corner angles.** The X30's fixed camera, calibrated so one lap = 360° (this implies an 86° field of view, right for a GoPro in linear mode), measures T1+T2 at 152°, T3 162°, T4 −143°, T14 −114° and T15 57°. These are smaller than the sketch for the hairpins. A landmark check decides it: the race-control building is dead ahead both at the end of the main straight and coming out of T3 in all three onboards. That fixes T1+T2+T3 at about 345°, where the sketch gives 364° and the X30 flow gives 314°. Night motion blur makes flow under-read fast rotation, so the sketch's corner angles were kept.
- **Footage-only map (`reconstruct_from_footage.py`, `compare_paths.py`).** The X30 lap was dead-reckoned from heading plus a dash-fitted speed model. It reproduces the corner sequence and rough proportions (2.5 % RMS from the outline after a best fit). Heading drift leaves a 12 % closure gap, and the path crosses itself, so it serves as a check, not as geometry. See `footage_vs_outline.png`.

The next big step up in accuracy would be a satellite or drone image of the circuit. It would pin down corner angles and radii that onboard video can only bound.

## Turn by turn (driving order, from the start/finish line)

`t` is the time in onboard 1 when the kart reaches the apex. "Ref km/h" is the simulated apex speed, scaled to the 1:05.915 lap.

| Turn | Dir | Angle | R min (m) | s apex (m) | Onboard t (s) | Ref km/h | What the footage shows |
|---|---|---|---|---|---|---|---|
| T1 | Left | 85° | 9.0 | 53 | 2.6 | 51 | End of the main straight, race-control building dead ahead, orange sculpture left |
| T2 | Left | 84° | 9.2 | 118 | 6.6 | 51 | Green/white apex kerb, short chute between T1 and T2 |
| T3 | Left | 191° | 11.4 | 300 | 16.6 | 57 | End of the bottom straight (dashed lane lines). Left up a short leg, then a hairpin onto the long diagonal. Yellow paint on entry. |
| T4 | Right | 248° | 8.0 | 411 | 22.7 | 48 | The lollipop, the biggest direction change on the lap. Green/white kerb on the outside at the exit, tyre stacks. |
| T5 | Left | 51° | 9.1 | 483 | 27.2 | 51 | Lollipop exit, kart runs over the yellow track-limit paint |
| T6 | Left | 48° | 8.7 | 516 | 29.4 | 50 | Step up to the inner straight |
| T7 | Right | 54° | 9.2 | 526 | 30.1 | 51 | Flick right, black tyre rows along the wall |
| T8 | Right | 82° | 9.5 | 593 | 34.1 | 52 | Drop into the column, kerb strike |
| T9 | Left | 66° | 13.7 | 632 | 36.6 | 62 | Fast left out of the column |
| T10 | Left | 88° | 7.5 | 706 | 40.6 | 46 | Bottom-right corner, kerb strike |
| T11 | Right | 65° | 8.7 | 738 | 42.8 | 50 | Kink, tyre wall on the right |
| T12 | Left | 153° | 7.6 | 792 | 46.4 | 47 | Hook onto the top-right straight, grid-box ladder on the left |
| T13 | Left | 105° | 6.1 | 865 | 51.1 | 42 | Turn into the V, orange sculpture straight ahead |
| T14 | Right | 166° | 6.5 | 923 | 55.1 | 43 | V hairpin, the slowest corner. Grid-box ladder on the exit. |
| T15 | Left | 63° | 12.3 | 982 | 59.0 | 59 | Onto the main straight over yellow paint and the green kerb |

The two onboards that cover T1–T8 show the same yaw pattern, with peaks within about 1 s of each other after allowing for speed: onboard 1 at 2.6, 6.6, 16.6 and 22.7 s; the mini kart at 7, 8, 16 and 22 s.

## Track furniture (as modelled)

- **Surface:** grey asphalt, 9 m wide, 11 m on the main straight, top-right straight and V exit. Runoff to the barriers is asphalt too.
- **Lines:** white edge lines all round. Dashed lane lines on the bottom straight and main straight. Chequered start/finish line.
- **Kerbs:** flat green/white (Saudi green) kerbs, about 1.3 m wide, on every apex. Exit kerbs on the outside of every corner of 80° or more.
- **Barriers:** New-Jersey concrete blocks painted red-pink and white, about 0.95 m high. Where two sections run side by side, they share a single wall, as in the footage. The outer perimeter has a tall pale-blue/grey wall behind the blocks.
- **Tyres:** rows of black tyre stacks in front of the barrier on the outside of every corner, with yellow stacks at the hairpins.
- **Painted:** yellow track-limit blocks (T3 entry, T5, T6, T15). Grid-box ladders on the main straight (right side), the top-right straight and the V exit (left side).
- **Surroundings:** 14 m floodlight poles around the perimeter with palms beside them. Race-control building to the west, orange landmark sculpture to the south-west, paddock trailers, Jeddah skyline lights.

## Known limits

- Absolute scale is about ±7 % (see step 4). Corner order, spacing and timing are confirmed by two independent full-lap onboards. Corner angles follow the sketch where the night footage can't resolve them.
- The 360-camera reframing smooths yaw by about 1.5 s, so turn timings are good to roughly ±0.5 s.
- Kerb lengths, tyre positions and exact barrier distances are inferred rules checked against the footage. They were not surveyed.
