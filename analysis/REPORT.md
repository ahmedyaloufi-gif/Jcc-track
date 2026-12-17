# JCC Karting track: video and layout analysis

How the replica in `index.html` was derived from the official layout outline plus three onboard videos. Everything here can be re-run with the scripts in this folder.

![Generated track map](track_map.png)

## Sources

| Source | What it gave us |
|---|---|
| Official layout outline (`data/official_layout.png`) | The exact shape. It was traced row by row into 110 centreline points (`layout_trace.py`). |
| Onboard 1: night, 360 cam, **1:05.915 fastest lap** (66 s, full lap) | Driving direction, start/finish position, turn timing, bumps, kerbs, walls, markings |
| Onboard 2: night, 360 cam, traffic (35 s) | The same corners seen again, plus the yellow paint and tyre walls |
| Onboard 3: daylight, behind-the-kart view, **competitive mini kart** (34 s, T15 → T8) | Clear daylight look at barriers, kerbs, grid boxes, palms and the skyline. It confirmed the T1–T8 order. Its timing was **not** used for scale, because a mini kart is slower than the rental kart in onboard 1. |

## Method

1. **Frame-by-frame yaw.** For every frame (30 fps) the horizontal optical flow of the horizon band (light poles, walls, skyline) is measured (`extract_yaw.py`, Lucas–Kanade, median of about 200 features). Integrated, this gives the kart's turning: + is left, − is right.
2. **Direction.** The yaw signal was correlated against a simulated lap of the traced layout in both directions (`align_video.py`). Anticlockwise gives **r = 0.84**; clockwise gives r = 0.63. The IAME track database also lists the circuit as anticlockwise.
3. **Start/finish.** The best alignment puts the start of the lap video about 48 m before T1, on the top straight. That is where the timing line sits in the replica (s = 0).
4. **Scale.** The outline has no scale bar. A quasi-steady lap sim of a 390cc rental kart (`lapsim.py`: 23 m/s top speed, 1.35 g lateral, 1.0 g braking) laps a 1.0 km version in about 65 s. That matches 1:05.915. The straight-line timings in the video also suggest about 1 km. One published figure (IAME) says 1,200 m. So treat scale as **±15 %**. To change it, set `TARGET_LENGTH` in `build_track.py` and everything rebuilds.
5. **Bumps.** Spikes in high-passed vertical image motion (camera pitch jolts) are mapped to lap distance (`bumps.py`). Every spike above 3 MADs lines up with a kerb or a corner entry. The first 5 s are excluded because of the animated text overlay. Conclusion: the surface is **flat** (reclaimed Corniche land, no visible elevation change). The jolts come from kerb strikes and a few small ridges of 1–2 cm, which are modelled as bumps.

## Turn by turn (driving order, from the start/finish line)

`t` is the time in onboard 1 when the kart reaches the apex. "Ref km/h" is the simulated apex speed, scaled to the 1:05.915 lap.

| Turn | Dir | Angle | R min (m) | s apex (m) | Onboard t (s) | Ref km/h | What the footage shows |
|---|---|---|---|---|---|---|---|
| T1 | Left | 86° | 8.4 | 47 | 2.6 | 45 | End of the main straight, race-control building dead ahead, orange sculpture left |
| T2 | Left | 86° | 8.3 | 106 | 6.6 | 45 | Green/white apex kerb, short chute between T1 and T2 |
| T3 | Left | 192° | 10.5 | 269 | 16.6 | 51 | End of the bottom straight (dashed lane lines). Left up a short leg, then a hairpin onto the long diagonal. Yellow paint on entry. |
| T4 | Right | 249° | 7.6 | 369 | 22.7 | 43 | The lollipop, the biggest direction change on the lap. Green/white kerb on the outside at the exit, tyre stacks. |
| T5 | Left | 52° | 8.8 | 434 | 27.3 | 46 | Lollipop exit, kart runs over the yellow track-limit paint |
| T6 | Left | 49° | 8.5 | 463 | 29.3 | 45 | Step up to the inner straight |
| T7 | Right | 53° | 8.7 | 473 | 30.1 | 46 | Flick right, black tyre rows along the wall |
| T8 | Right | 82° | 8.8 | 532 | 34.1 | 46 | Drop into the column, kerb strike |
| T9 | Left | 67° | 12.7 | 568 | 36.6 | 56 | Fast left out of the column |
| T10 | Left | 88° | 7.0 | 634 | 40.6 | 41 | Bottom-right corner, kerb strike |
| T11 | Right | 66° | 8.3 | 662 | 42.8 | 45 | Kink, tyre wall on the right |
| T12 | Left | 154° | 7.0 | 711 | 46.4 | 41 | Hook onto the top-right straight, grid-box ladder on the left |
| T13 | Left | 107° | 5.7 | 776 | 51.0 | 37 | Turn into the V, orange sculpture straight ahead |
| T14 | Right | 166° | 5.9 | 829 | 55.2 | 38 | V hairpin, the slowest corner. Grid-box ladder on the exit. |
| T15 | Left | 64° | 11.4 | 881 | 59.1 | 53 | Onto the main straight over yellow paint and the green kerb |

The two onboards that cover T1–T8 show the same yaw pattern, with peaks within about 1 s of each other after allowing for speed: onboard 1 at 2.6, 6.6, 16.6 and 22.7 s; the mini kart at 7, 8, 16 and 22 s.

## Track furniture (as modelled)

- **Surface:** grey asphalt, 9 m wide, 11 m on the main straight, top-right straight and V exit. It narrows to 8.1 m where sections run close together. Runoff to the barriers is asphalt too.
- **Lines:** white edge lines all round. Dashed lane lines on the bottom straight and main straight. Chequered start/finish line.
- **Kerbs:** flat green/white (Saudi green) kerbs, about 1.3 m wide, on every apex. Exit kerbs on the outside of every corner of 80° or more.
- **Barriers:** New-Jersey concrete blocks painted red-pink and white, about 0.95 m high. Where two sections run side by side, they share a single wall, as in the footage. The outer perimeter has a tall pale-blue/grey wall behind the blocks.
- **Tyres:** rows of black tyre stacks in front of the barrier on the outside of every corner, with yellow stacks at the hairpins.
- **Painted:** yellow track-limit blocks (T3 entry, T5, T6, T15). Grid-box ladders on the main straight (right side), the top-right straight and the V exit (left side).
- **Surroundings:** 14 m floodlight poles around the perimeter with palms beside them. Race-control building to the west, orange landmark sculpture to the south-west, paddock trailers, Jeddah skyline lights.

## Known limits

- Absolute scale is ±15 % (see step 4). Proportions and turn order come straight from the official outline.
- The 360-camera reframing smooths yaw by about 1.5 s, so turn timings are good to roughly ±0.5 s.
- Kerb lengths, tyre positions and exact barrier distances are inferred rules checked against the footage. They were not surveyed.
