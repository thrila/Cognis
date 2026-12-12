"""Original score for the demo video: a driving synth bass and arpeggio with 8-bit square
blips, in the spirit of 80s synth soundtracks and arcade chiptunes (no samples or melodies
from any existing work). Synced to the scene cues design/record-demo.mjs writes.

Usage: python -I design/demo-music.py <cues.json> <seconds> <out.wav>
"""
import json
import sys

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt

SR = 44100
BPM = 120
BEAT = 60 / BPM

cues_path, total, out_path = sys.argv[1], float(sys.argv[2]), sys.argv[3]
cues = {c["name"]: c["t"] for c in json.load(open(cues_path, encoding="utf8"))}
N = int(total * SR)
mix = np.zeros(N)


def hz(midi):
    return 440.0 * 2 ** ((midi - 69) / 12)


def env(n, a=0.005, r=0.08):
    e = np.ones(n)
    na, nr = min(int(a * SR), n), min(int(r * SR), n)
    e[:na] = np.linspace(0, 1, na)
    e[n - nr:] *= np.linspace(1, 0, nr)
    return e


def add(sig, t, gain):
    i = int(t * SR)
    if i >= N:
        return
    j = min(N, i + len(sig))
    mix[i:j] += sig[: j - i] * gain


def saw(f, d):
    t = np.arange(int(d * SR)) / SR
    return 2 * ((t * f) % 1) - 1


def square(f, d, duty=0.5):
    t = np.arange(int(d * SR)) / SR
    return np.where((t * f) % 1 < duty, 1.0, -1.0)


def lowpass(x, cutoff):
    return sosfilt(butter(2, cutoff, fs=SR, output="sos"), x)


# A minor: Am F C G, one chord per bar (4 beats).
CHORDS = [(57, 60, 64), (53, 57, 60), (48, 52, 55), (55, 59, 62)]
rug, report = cues["rug"], cues["report"]
end = cues["end"]

t = 0.0
step = BEAT / 4  # sixteenth notes
k = 0
while t < total - 1.5:
    bar = int(t / (4 * BEAT))
    chord = CHORDS[bar % 4]
    dark = rug <= t < report  # after the rug: half-time and filtered
    intro = t < cues["home"] - 0.2
    # bass: eighth-note pulse on the root, an octave down
    if k % 2 == 0 and not (dark and k % 4):
        b = saw(hz(chord[0] - 24), step * 1.8) * env(int(step * 1.8 * SR), r=0.05)
        add(lowpass(b, 500 if dark else 900), t, 0.30)
    # arpeggio: square sixteenths over the chord, up an octave
    if not intro and not dark:
        note = chord[k % 3] + 12 + (12 if k % 8 >= 6 else 0)
        a = square(hz(note), step * 0.9, duty=0.25) * env(int(step * 0.9 * SR), r=0.03)
        add(lowpass(a, 3500), t, 0.06)
    # drums: kick on beats, closed hat on off-eighths
    if k % 4 == 0 and not intro and not (dark and k % 8):
        d = 0.25
        tt = np.arange(int(d * SR)) / SR
        kick = np.sin(2 * np.pi * np.cumsum(50 + 110 * np.exp(-tt * 30)) / SR) * np.exp(-tt * 14)
        add(kick, t, 0.55)
    if k % 4 == 2 and not intro and not dark:
        n = np.random.default_rng(k).uniform(-1, 1, int(0.04 * SR)) * env(int(0.04 * SR), r=0.035)
        add(sosfilt(butter(2, 7000, btype="high", fs=SR, output="sos"), n), t, 0.10)
    t += step
    k += 1

# pad: sustained chord, slow attack, under everything
for bar in range(int(total / (4 * BEAT)) + 1):
    t0 = bar * 4 * BEAT
    d = 4 * BEAT
    chord = CHORDS[bar % 4]
    pad = sum(saw(hz(n) * det, d) for n in chord for det in (0.997, 1.003))
    add(lowpass(pad, 1200) * env(int(d * SR), a=0.4, r=0.4), t0, 0.022)

# 8-bit blip on each caption change
for name, ct in cues.items():
    if name in ("hook", "stop", "rug", "end"):
        continue
    for i, n in enumerate((84, 91)):
        add(square(hz(n), 0.06, 0.5) * env(int(0.06 * SR), r=0.02), ct + i * 0.06, 0.07)

# the rug: a falling square glide plus a filtered noise drop
d = 1.6
tt = np.arange(int(d * SR)) / SR
f = 880 * np.exp(-tt * 2.6)
glide = np.where((np.cumsum(f) / SR) % 1 < 0.5, 1.0, -1.0) * np.exp(-tt * 1.2)
add(glide, rug, 0.12)
noise = np.random.default_rng(7).uniform(-1, 1, len(tt)) * np.exp(-tt * 2)
add(lowpass(noise, 1200), rug, 0.25)

# end card: a rising sweep into a held A minor chord
d = 1.2
tt = np.arange(int(d * SR)) / SR
f = 220 * np.exp(tt * 1.8)
add(np.where((np.cumsum(f) / SR) % 1 < 0.5, 1.0, -1.0) * np.linspace(0, 1, len(tt)), end - d, 0.07)
d = total - end
hold = sum(saw(hz(n), d) + square(hz(n + 12), d, 0.25) * 0.3 for n in (57, 60, 64, 69))
add(lowpass(hold, 2000) * env(int(d * SR), a=0.02, r=d * 0.8), end, 0.05)

# master: gentle fade in and out, normalise to -1 dBFS
fade = np.ones(N)
fade[: int(0.5 * SR)] = np.linspace(0, 1, int(0.5 * SR))
fade[-int(1.5 * SR):] = np.linspace(1, 0, int(1.5 * SR))
mix *= fade
mix = np.tanh(mix * 1.2)
mix *= 0.89 / np.max(np.abs(mix))
wavfile.write(out_path, SR, (mix * 32767).astype(np.int16))
print(f"{out_path}: {total:.1f}s")
