"""Decode NOAA APT recordings into time-aligned image strips and web audio.

Usage: python3 tools/prepare.py WAV_DIR
Each output row is half a second of signal, so row = playback seconds * 2.
Nothing is enhanced or filled in: the only image correction is the slant
caused by the receiver's clock drift, plus one black/white level per pass.
"""
import json, subprocess, sys, wave
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.signal import butter, hilbert, resample_poly, sosfiltfilt

ROOT = Path(__file__).resolve().parent.parent
# name, recording, start second of the 30-second excerpt used in the short version
PASSES = [("barcelona", "2025_06_audio-62.wav", 265), ("gilboa", "2025_06_audio-65.wav", 330),
          ("pune", "2025_06_audio-66.wav", 372), ("seattle", "2025_06_audio-67.wav", 120)]
W = 2080  # samples per APT line at 4160 Hz

def load(path):
    with wave.open(str(path)) as w:
        sr = w.getframerate()
        return sr, np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768

def lines(sr, x):
    y = resample_poly(x, 20800, sr)
    band = butter(4, [400, 4400], "band", fs=20800, output="sos")
    env = resample_poly(np.abs(hilbert(sosfiltfilt(band, y))), 1, 5)
    n = len(env) // W
    return env[: n * W].reshape(n, W)

def carrier(sr, x):
    """Strength of the 2400 Hz subcarrier over background noise, dB, per second."""
    out, win = [], np.hanning(sr)
    f = np.fft.rfftfreq(sr, 1 / sr)
    for i in range(0, len(x) - sr, sr):
        p = np.abs(np.fft.rfft(x[i:i + sr] * win)) ** 2
        out.append(10 * np.log10(p[(f > 2385) & (f < 2415)].mean() / p[(f > 4300) & (f < 5200)].mean()))
    return np.array(out)

def deslant(im):
    sync = np.array(([-1] * 4 + ([1] * 2 + [-1] * 2) * 7 + [-1] * 8)[:39], float)
    sync -= sync.mean()
    off, weight = [], []
    for row in im:
        r = (row - row.mean()) / (row.std() + 1e-6)
        c = np.correlate(np.concatenate([r, r[:39]]), sync, "same")[:W]
        k = int(np.argmax(c)); off.append(k); weight.append(c[k])
    off, weight = np.array(off, float), np.array(weight)
    good = weight > np.percentile(weight, 60)
    t = np.arange(len(im))
    a = np.unwrap(off[good] / W * 2 * np.pi) * W / (2 * np.pi)
    keep = np.abs(a - np.median(a)) < 400
    tg, ag = t[good][keep], a[keep]
    # running median follows real clock drift and ignores lines lost in noise
    half = 20
    med = np.array([np.median(ag[max(0, i - half): i + half + 1]) for i in range(len(ag))])
    ok = np.abs(ag - med) < 12
    shift = np.interp(t, tg[ok], np.convolve(np.pad(med[ok], 10, "edge"), np.ones(21) / 21, "valid")) - 19
    return np.stack([np.roll(r, -int(round(s))) for r, s in zip(im, shift)])

def main(src):
    meta = {}
    for name, f, cut in PASSES:
        sr, x = load(Path(src) / f)
        im, db = lines(sr, x), carrier(sr, x)
        alive = np.median(db) > 12
        if alive:
            im = deslant(im)
            mask = np.resize(np.append(np.repeat(db > 25, 2), [False] * 4), len(im))
            strong = im[mask] if mask.sum() > 40 else im
        else:
            strong = im
        lo, hi = np.percentile(strong, [0.5, 99.5])
        img = Image.fromarray((np.clip((im - lo) / (hi - lo), 0, 1) * 255).astype("u1"))
        img = img.resize((1040, img.height), Image.BOX)
        img.save(ROOT / "img" / f"{name}.webp", quality=72, method=6)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(Path(src) / f), "-ac", "1",
                        "-ar", "22050", "-b:a", "40k", str(ROOT / "audio" / f"{name}.mp3")], check=True)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", str(cut), "-t", "30", "-i", str(Path(src) / f),
                        "-ac", "1", "-ar", "22050", "-b:a", "56k", str(ROOT / "audio" / f"{name}-short.mp3")], check=True)
        meta[name] = dict(seconds=round(len(x) / sr, 1), rows=im.shape[0], carrier_db_median=round(float(np.median(db)), 1),
                          db=[int(round(v)) for v in db[::4]])
        print(name, meta[name]["seconds"], im.shape, meta[name]["carrier_db_median"], "alive" if alive else "static")
    (ROOT / "passes.json").write_text(json.dumps(meta))

if __name__ == "__main__":
    main(sys.argv[1])
