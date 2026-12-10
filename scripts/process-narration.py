#!/usr/bin/env python3
"""
Prepare narration clips for stitching.

  raw clips:        audio-src/narration/*.mp3   (what you record / export, untouched)
  processed output: public/audio/narration/*.mp3 (what the game loads)

For every clip: trim dead air at the start and end (keeping a few ms so nothing is clipped),
match the loudness to one target so stitched sentences sound even, and never exceed the peak ceiling.
Re-run any time: it always starts from the raw files. Needs ffmpeg. Stdlib only.

  python3 scripts/process-narration.py            # all clips
  python3 scripts/process-narration.py player_3   # just some
  python3 scripts/process-narration.py --target -18
"""
import argparse, glob, os, re, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'audio-src', 'narration')
DST = os.path.join(ROOT, 'public', 'audio', 'narration')
SILENCE_DB = -45      # quieter than this counts as dead air
KEEP_START = 0.03     # seconds of lead-in kept before the first sound
KEEP_END = 0.05       # seconds of tail kept after the last sound
PEAK_CEILING = 0.89   # linear, about -1 dBFS


def run(args):
    return subprocess.run(args, capture_output=True, text=True)


def loudness(path):
    r = run(['ffmpeg', '-nostats', '-i', path, '-af', 'ebur128=peak=true', '-f', 'null', '-'])
    tail = r.stderr.split('Summary:')[-1]
    m = re.search(r'I:\s+(-?[\d.]+) LUFS', tail)
    return float(m.group(1)) if m else None


def duration(path):
    r = run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path])
    return float(r.stdout.strip())


def trim_filter():
    def cut(keep):
        return f'silenceremove=start_periods=1:start_threshold={SILENCE_DB}dB:start_silence={keep}'
    # trim the front, flip, trim the (former) back, flip again; pauses inside a word are left alone
    return f'{cut(KEEP_START)},areverse,{cut(KEEP_END)},areverse'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='*', help='clip ids to process (default: all)')
    ap.add_argument('--target', type=float, default=-20.0, help='integrated loudness in LUFS (default -20)')
    a = ap.parse_args()
    files = sorted(glob.glob(os.path.join(SRC, '*.mp3')))
    if a.names:
        files = [f for f in files if os.path.splitext(os.path.basename(f))[0] in a.names]
    if not files:
        sys.exit(f'No clips found in {SRC}')
    os.makedirs(DST, exist_ok=True)
    print(f'{"clip":<22}{"length":>14}{"loudness":>16}')
    for f in files:
        name = os.path.basename(f)
        with tempfile.TemporaryDirectory() as td:
            tmp = os.path.join(td, 'trim.wav')
            r = run(['ffmpeg', '-y', '-i', f, '-af', trim_filter(), '-ar', '44100', '-ac', '1', tmp])
            if r.returncode != 0:
                print(f'{name}: trim failed\n{r.stderr[-400:]}'); continue
            before_i = loudness(f)
            i = loudness(tmp)
            if i is None or i < -60:
                print(f'{name}: too quiet to measure, copied as-is'); run(['cp', f, os.path.join(DST, name)]); continue
            gain = a.target - i
            out = os.path.join(DST, name)
            r = run(['ffmpeg', '-y', '-i', tmp, '-af', f'volume={gain:.2f}dB,alimiter=limit={PEAK_CEILING}:level=disabled',
                     '-ar', '44100', '-ac', '1', '-codec:a', 'libmp3lame', '-q:a', '2', out])
            if r.returncode != 0:
                print(f'{name}: encode failed\n{r.stderr[-400:]}'); continue
            after_i = loudness(out)
            print(f'{name:<22}{duration(f):>6.2f}s>{duration(out):>5.2f}s{before_i:>9.1f} >{after_i:>6.1f} LUFS')


if __name__ == '__main__':
    main()
