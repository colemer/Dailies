#!/usr/bin/env python3
"""Edit one Dailies day into its hook versions, following LAYOUT.md.

usage: edit_day.py PLAN.json DAY CLIPS_DIR OUT_DIR [--proof IMG ...]
CLIPS_DIR holds the clips Dailies shares: hook-A-*.mp4 ... hook-E-*.mp4 and
body-01-*.mp4 ... body-05-*.mp4 (intro, three body clips, CTA). Captions come
from the script, timed to the speech found in each clip.
"""
import json, re, subprocess, sys, os, glob, argparse
import numpy as np

W, H = 1080, 1920
# Zones from LAYOUT.md (pixels)
HOOK = dict(cx=586, cy=393, l=221, r=950)        # text hook / CTA box
CAP = dict(cx=629, cy=1181, l=313, r=945)        # captions
IMG_TOP = [(610, 375), (610, 520)]               # proof stat labels, stacked
IMG_BOT = dict(x=227, y=1286, w=718, h=260)      # proof screenshots
EYE = 0.40                                       # eyeline, kept fixed when punching in

def speech(f):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', f, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], capture_output=True).stdout
    a = np.frombuffer(raw, np.float32); hop = 320; n = len(a) // hop
    db = 20 * np.log10(np.sqrt((a[:n * hop].reshape(n, hop) ** 2).mean(1) + 1e-12))
    thr = max(np.percentile(db, 10) + 10, np.percentile(db, 95) - 28)
    segs = []
    for i in np.where(db > thr)[0]:
        if segs and i - segs[-1][1] <= 7: segs[-1][1] = i
        else: segs.append([i, i])
    segs = [(s * .02, (e + 1) * .02) for s, e in segs if e - s + 1 >= 4]
    return len(a) / 16000, segs or [(0, len(a) / 16000)]

def ts(t):
    t = max(0, t); return f'{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}'

def word_times(text, segs, t0):
    words = text.split()
    wts = [len(re.sub(r'\W', '', w)) + 2 + (2 if re.search(r'[.,:?!]$', w) else 0) for w in words]
    total = sum(wts) or 1; voiced = sum(e - s for s, e in segs)
    def at(frac):
        x = frac * voiced
        for s, e in segs:
            if x <= e - s: return s + x
            x -= e - s
        return segs[-1][1]
    out, c = [], 0
    for w, wt in zip(words, wts):
        out.append((w, at(c / total) - t0, at((c + wt) / total) - t0)); c += wt
    return out

def chunks(wt):
    out, cur = [], []
    for w in wt:
        cur.append(w)
        if len(cur) >= 3 or len(' '.join(x[0] for x in cur)) >= 13 or re.search(r'[.,:?!]$', w[0]):
            out.append(cur); cur = []
    if cur: out.append(cur)
    return out

HEAD = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Montserrat Black,82,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,7,3,5,{CAP['l']},{W - CAP['r']},0,1
Style: Head,Montserrat ExtraBold,54,&H00141414,&H00141414,&H00FFFFFF,&H00FFFFFF,0,0,0,0,100,100,0,0,3,20,0,5,{HOOK['l']},{W - HOOK['r']},0,1
Style: Proof,Montserrat Black,54,&H00141414,&H00141414,&H0047D7FF,&H0047D7FF,0,0,0,0,100,100,0,0,3,18,0,5,240,110,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
esc = lambda t: t.replace('{', '(').replace('}', ')').replace('\\', '/')
POP = '\\fad(80,0)\\t(0,120,\\fscx108\\fscy108)\\t(120,200,\\fscx100\\fscy100)'

def render(name, src, text, zoom, role, v, seg_dir, proofs):
    dur, segs = speech(src)
    start = max(0.0, segs[0][0] - 0.10)
    end = min(dur, segs[-1][1] + (0.55 if role == 'close' else 0.18)); D = end - start
    wt = word_times(text, segs, start); ev = []
    cs = chunks(wt)
    for i, ch in enumerate(cs):
        a = ch[0][1] - .04; b = cs[i + 1][0][1] - .04 if i + 1 < len(cs) else min(D, ch[-1][2] + .3)
        ev.append(f"Dialogue: 1,{ts(a)},{ts(b)},Cap,,0,0,0,,{{\\pos({CAP['cx']},{CAP['cy']})\\fad(40,0)\\t(0,90,\\fscx106\\fscy106)\\t(90,160,\\fscx100\\fscy100)}}{esc(' '.join(w[0] for w in ch)).upper()}")
    if role == 'hook':
        ev.append(f"Dialogue: 0,{ts(0)},{ts(D)},Head,,0,0,0,,{{\\pos({HOOK['cx']},{HOOK['cy']})\\fad(120,0)}}{esc(v['title']).upper()}")
    if role == 'close' and v.get('cta'):
        ev.append(f"Dialogue: 0,{ts(.15)},{ts(D)},Proof,,0,0,0,,{{\\pos({HOOK['cx']},{HOOK['cy']}){POP}}}COMMENT “{v['cta']['keyword']}” BELOW")
    overlays = []
    if role == 'intro':
        for k, label in enumerate(v.get('stats', [])[:2]):
            t = D * (0.30 + 0.30 * k)
            x, y = IMG_TOP[k]
            ev.append(f"Dialogue: 0,{ts(t)},{ts(D)},Proof,,0,0,0,,{{\\pos({x},{y}){POP}}}{esc(label)}")
        if proofs:
            span = (D - 0.8) / len(proofs)
            overlays = [(p, 0.8 + i * span, 0.8 + (i + 1) * span) for i, p in enumerate(proofs)]
    ass = os.path.join(seg_dir, f'{name}.ass'); open(ass, 'w').write(HEAD + '\n'.join(ev) + '\n')
    crop = f'crop=iw/{zoom}:ih/{zoom}:(iw-iw/{zoom})/2:(ih-ih/{zoom})*{EYE},' if zoom != 1 else ''
    base = f'[0:v]fps=30,{crop}scale={W}:{H}:flags=lanczos,setsar=1[b0]'
    chain, last = [base], 'b0'
    inputs = ['-ss', f'{start:.3f}', '-t', f'{D:.3f}', '-i', src]
    for i, (p, a, b) in enumerate(overlays):
        inputs += ['-loop', '1', '-t', f'{D:.3f}', '-i', p]
        chain.append(f"[{i + 1}:v]scale={IMG_BOT['w']}:{IMG_BOT['h']}:force_original_aspect_ratio=decrease,format=rgba,fade=t=in:st={a:.2f}:d=0.15:alpha=1[p{i}]")
        chain.append(f"[{last}][p{i}]overlay=x={IMG_BOT['x']}+({IMG_BOT['w']}-w)/2:y={IMG_BOT['y']}+({IMG_BOT['h']}-h)/2:enable='between(t,{a:.2f},{b:.2f})'[b{i + 1}]")
        last = f'b{i + 1}'
    chain.append(f"[{last}]ass={ass}[v]")
    af = f'aformat=sample_rates=48000:channel_layouts=stereo,highpass=f=80,afade=t=in:d=0.02,afade=t=out:st={D - .04:.3f}:d=0.04'
    out = os.path.join(seg_dir, f'{name}.mp4')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', *inputs, '-filter_complex', ';'.join(chain), '-map', '[v]', '-map', '0:a',
                    '-af', af, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p', '-r', '30',
                    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-t', f'{D:.3f}', out], check=True)
    return out, D

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('plan'); ap.add_argument('day', type=int); ap.add_argument('clips'); ap.add_argument('out')
    ap.add_argument('--proof', nargs='*', default=[]); a = ap.parse_args()
    plan = json.load(open(a.plan)); v = next(x for x in plan['videos'] if x['day'] == a.day)
    groups = v['script']['groups']; hooks = groups[0]['shots']; rest = groups[1]['shots']
    seg = os.path.join(a.out, 'seg'); os.makedirs(seg, exist_ok=True)
    find = lambda pre: (sorted(glob.glob(os.path.join(a.clips, f'*{pre}*.mp4'))) or [None])[0]
    segs = {}
    for h in hooks:
        L = chr(64 + h['hook']); f = find(f'hook-{L}-')
        if f: segs[L] = render(f'hook-{L}', f, h['lines'], 1.0, 'hook', v, seg, [])
    names = []
    for i, sh in enumerate(rest):
        f = find(f'body-{i + 1:02d}-'); assert f, f'missing body clip {i + 1}'
        zoom = 1.12 if sh['role'] == 'body' and i % 2 == 1 else 1.0
        names.append(render(f'rest-{i + 1}', f, sh['lines'], zoom, sh['role'], v, seg, a.proof if sh['role'] == 'intro' else []))
    for L, (hf, hd) in segs.items():
        lst = os.path.join(seg, 'list.txt'); open(lst, 'w').write(''.join(f"file '{os.path.abspath(p)}'\n" for p in [hf] + [n[0] for n in names]))
        out = os.path.join(a.out, f'Day {a.day} - Version {L}.mp4')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', lst, '-c:v', 'copy', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11',
                        '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-movflags', '+faststart', out], check=True)
        print(f'{out}: {hd + sum(n[1] for n in names):.1f}s', flush=True)

if __name__ == '__main__':
    main()
