# JCC Karting track replica

A 3D, drivable replica of the kart track at the Jeddah Corniche Circuit. It was rebuilt from eight onboard videos, analysed frame by frame. Corner angles come from a fixed-camera X30 lap at dusk, straight lengths from corner timing in two full laps, and the scale from X30 dash speeds. The layout sketch was only a starting shape.

- **Open `index.html`** in a browser. It works straight from disk; no server is needed. Drive with the arrow keys or WASD (R resets, C changes camera). You can also watch the reference lap at the recorded 1:05.915 pace, race its ghost, and switch between day and night.
- **Track data:** `track/jcc_track.json` (and `jcc_track.js`, the same data for `file://`). It holds the centreline every 1 m with width, wall offsets and reference speed and time, plus turns, kerbs, tyres, markings, bumps, light poles and landmarks. All units are metres; s is measured from the start/finish line, anticlockwise.
- **How it was derived:** [`analysis/REPORT.md`](analysis/REPORT.md).

## Rebuild

```bash
pip install numpy scipy pillow opencv-python-headless
python analysis/build_track.py        # -> track/jcc_track.json, track/jcc_track.js
python analysis/render_map.py         # -> analysis/track_map.png
python analysis/align_video.py        # direction / start-line check against the onboard
# re-extract yaw from a new onboard video:
python analysis/extract_yaw.py VIDEO.mp4 out.json X0 X1 Y0 Y1
```

`TARGET_LENGTH` in `analysis/build_track.py` sets the overall scale (default 1,115 m, measured from the X30 onboard).
