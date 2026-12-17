"""Overlay the footage-derived path on the traced outline (best similarity transform).
Writes footage_vs_outline.png and prints the RMS gap."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from geometry import centerline, resample_closed
HERE = os.path.dirname(os.path.abspath(__file__))


def load_footage(name='data/footage_path.json'):
    F = json.load(open(os.path.join(HERE, name)))
    return np.c_[F['x'], F['y']], F


def procrustes(A, B):
    """Similarity transform of B onto A (both N x 2, corresponding points); returns B', rms."""
    ma, mb = A.mean(0), B.mean(0); A0, B0 = A - ma, B - mb
    U, S, Vt = np.linalg.svd(B0.T @ A0); R = U @ Vt
    if np.linalg.det(R) < 0: return None, 1e9
    s = S.sum() / (B0 ** 2).sum(); Bp = s * B0 @ R + ma
    return Bp, float(np.sqrt(((Bp - A) ** 2).sum(1).mean()))


def best_match(ref, path, n=400):
    A, _ = resample_closed(ref, ref_len(ref) / n); A = A[:n]
    B0, _ = resample_closed(path, ref_len(path) / n); B0 = B0[:n]
    best = (1e9, None, 0)
    for sh in range(0, n, 2):
        Bp, rms = procrustes(A, np.roll(B0, -sh, 0))
        if rms < best[0]: best = (rms, Bp, sh)
    return A, best


def ref_len(p):
    return np.linalg.norm(np.diff(np.vstack([p, p[:1]]), axis=0), axis=1).sum()


def draw(A, Bp, out, title):
    mn = np.minimum(A.min(0), Bp.min(0)) - 20; mx = np.maximum(A.max(0), Bp.max(0)) + 20
    S = 1100 / (mx[0] - mn[0]); W = 1100 + 40; H = int((mx[1] - mn[1]) * S) + 80
    im = Image.new('RGB', (W, H), (20, 22, 28)); g = ImageDraw.Draw(im)
    P = lambda p: (20 + (p[0] - mn[0]) * S, 60 + (mx[1] - p[1]) * S)
    g.line([P(p) for p in np.vstack([A, A[:1]])], fill=(120, 120, 130), width=10)
    g.line([P(p) for p in np.vstack([Bp, Bp[:1]])], fill=(0, 200, 110), width=3)
    x, y = P(Bp[0]); g.ellipse([x - 6, y - 6, x + 6, y + 6], fill=(255, 255, 255))
    try: f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 16)
    except Exception: f = ImageFont.load_default()
    g.text((20, 15), title, fill=(230, 230, 230), font=f)
    im.save(out)


if __name__ == '__main__':
    path, F = load_footage(sys.argv[1] if len(sys.argv) > 1 else 'data/footage_path.json')
    ref, L = centerline(1.0, 1.0)
    A, (rms, Bp, sh) = best_match(ref, path)
    sc = ref_len(Bp) / ref_len(path)
    print(f'RMS gap after best similarity fit: {rms:.1f} outline-px ({rms / ref_len(A) * 100:.1f} % of lap length)')
    draw(A, Bp, os.path.join(HERE, 'footage_vs_outline.png'),
         f'grey = traced outline, green = dead-reckoned X30 lap (fitted), RMS gap {rms / ref_len(A) * 100:.1f}% of lap')
