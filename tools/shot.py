"""Picture of a piece of a world (from dump.mjs) with the game's own textures. Usage: python tools/shot.py in.json out.png [--turn 0-3] [--px 16] [--crop x0 z0 x1 z1]
Textures are read from your own Minecraft client jar and never copied into this repo."""
import json, sys, glob, os, zipfile, io
import numpy as np
from PIL import Image
A = sys.argv; opt = lambda k, d, n=1: (A[A.index(k) + 1:A.index(k) + 1 + n] if k in A else d)
JAR = glob.glob(os.path.expandvars(r'%APPDATA%\PrismLauncher\libraries\com\mojang\minecraft\*\minecraft-1.21.6-client.jar')) or glob.glob(os.path.expandvars(r'%APPDATA%\PrismLauncher\**\minecraft-1.21.6-client.jar'), recursive=True)
Z = zipfile.ZipFile(JAR[0]); names = set(Z.namelist()); B = 'assets/minecraft/'
PX = int(opt('--px', [16])[0]); T = int(opt('--turn', [0])[0])
def J(p):
    return json.loads(Z.read(B + p + '.json')) if B + p + '.json' in names else {}
def model(m):
    tex = {}; 
    while m:
        j = J('models/' + m.split(':')[-1]); tex = {**j.get('textures', {}), **tex}; m = j.get('parent')
    return tex
tcache = {}
def tex(name):
    if name in tcache: return tcache[name]
    p = B + 'textures/' + name.split(':')[-1] + '.png'
    im = Image.open(io.BytesIO(Z.read(p))).convert('RGBA') if p in names else Image.new('RGBA', (16, 16), (200, 0, 200, 255))
    im = im.crop((0, 0, 16, 16)); tcache[name] = np.asarray(im).astype(np.float32); return tcache[name]
def faces(b):
    s = J('blockstates/' + b); v = s.get('variants') or {}
    m = next(iter(v.values()), None)
    if m is None and s.get('multipart'): m = s['multipart'][0]['apply']
    if isinstance(m, list): m = m[0]
    t = model(m['model']) if m else {}
    def g(*ks):
        for k in ks:
            q = t.get(k); n = 0
            while isinstance(q, str) and q.startswith('#') and n < 6: q = t.get(q[1:]); n += 1
            if isinstance(q, str): return q
        for q in t.values():
            if isinstance(q, str) and not q.startswith('#'): return q
        return 'block/stone'
    top, side = g('top', 'up', 'end', 'all', 'texture', 'particle'), g('side', 'front', 'south', 'north', 'all', 'wall', 'texture', 'cross', 'particle')
    if b == 'grass_block': top, side = 'block/grass_block_top', 'block/grass_block_side'
    return top, side
GREEN, LEAF, WATER = (0.57, 0.74, 0.35), (0.42, 0.60, 0.24), (0.25, 0.42, 0.85)
def tint(b, face):
    if b in ('short_grass', 'tall_grass', 'fern', 'large_fern', 'bush') or (b == 'grass_block' and face == 't'): return GREEN
    if b.endswith('leaves') and not b.startswith(('cherry', 'azalea', 'flowering', 'pale')): return LEAF
    if b.endswith('leaves') and b.startswith('birch'): return (0.5, 0.65, 0.33)
    if b == 'vine' or b == 'lily_pad': return LEAF
    if b == 'water': return WATER
    return (1, 1, 1)
R = {'north': 'east', 'east': 'south', 'south': 'west', 'west': 'north'}
def boxes(p):
    b = p['name']; f = p.get('facing', 'north'); top = p.get('half') == 'top' or p.get('type') == 'top'
    for _ in range(T): f = R.get(f, f)
    half = {'north': (0, 0, 0, 1, 1, .5), 'south': (0, 0, .5, 1, 1, 1), 'west': (0, 0, 0, .5, 1, 1), 'east': (.5, 0, 0, 1, 1, 1)}.get(f, (0, 0, 0, 1, 1, 1))
    if b.endswith('stairs'):
        lo = (0, .5, 0, 1, 1, 1) if top else (0, 0, 0, 1, .5, 1); h = list(half); h[1], h[4] = (0, .5) if top else (.5, 1)
        return [tuple(h), lo] if top else [lo, tuple(h)]
    if b.endswith('slab') and p.get('type') != 'double': return [(0, .5, 0, 1, 1, 1) if top else (0, 0, 0, 1, .5, 1)]
    flat = {'north': (0, 0, .82, 1, 1, 1), 'south': (0, 0, 0, 1, 1, .18), 'west': (.82, 0, 0, 1, 1, 1), 'east': (0, 0, 0, .18, 1, 1)}.get(f, (0, 0, 0, 1, .18, 1))
    if b.endswith('trapdoor'): return [flat] if str(p.get('open')).lower() == 'true' else [(0, .82, 0, 1, 1, 1) if top else (0, 0, 0, 1, .18, 1)]
    if b.endswith('door'): return [flat]
    if b.endswith('_wall') or 'fence' in b:
        w = .25 if b.endswith('_wall') else .12; out = [(.5 - w, 0, .5 - w, .5 + w, 1, .5 + w)]; q = {k: p.get(k) for k in R}
        for _ in range(T): q = {R[k]: v for k, v in q.items()}
        arm = {'north': (.4, .3, 0, .6, .9, .5), 'south': (.4, .3, .5, .6, .9, 1), 'west': (0, .3, .4, .5, .9, .6), 'east': (.5, .3, .4, 1, .9, .6)}
        on = [arm[k] for k, v in q.items() if str(v).lower() not in ('none', 'false')]
        return sorted(on + out, key=lambda a: a[0] + a[2])
    if b.endswith('pane') or b == 'iron_bars':
        q = {k: str(p.get(k)).lower() == 'true' for k in R}
        for _ in range(T): q = {R[k]: v for k, v in q.items()}
        return [(0, 0, .42, 1, 1, .58)] if q['east'] or q['west'] else [(.42, 0, 0, .58, 1, 1)]
    if 'carpet' in b or b in ('snow', 'rail', 'lily_pad', 'leaf_litter') or 'pressure_plate' in b: return [(0, 0, 0, 1, .08, 1)]
    if 'torch' in b or b in ('lightning_rod', 'end_rod', 'chain'): return [(.42, 0, .42, .58, .7, .58)]
    if 'lantern' in b and 'sea' not in b and 'jack' not in b: return [(.3, 0, .3, .7, .55, .7)]
    if b.endswith('_bed'): return [(0, 0, 0, 1, .55, 1)]
    if b in ('dirt_path', 'farmland'): return [(0, 0, 0, 1, .94, 1)]
    if b == 'campfire': return [(0, 0, 0, 1, .4, 1)]
    if 'banner' in b: return [flat]
    if b == 'water': return [(0, 0, 0, 1, .88, 1)]
    return [(0, 0, 0, 1, 1, 1)]
CROSS = ('grass', 'fern', 'bush', 'poppy', 'dandelion', 'cornflower', 'bluet', 'tulip', 'daisy', 'allium', 'orchid', 'sapling', 'wheat', 'carrots', 'potatoes', 'beetroots', 'lilac', 'peony', 'sunflower', 'valley', 'cobweb', 'sugar_cane', 'seagrass', 'kelp', 'wildflowers', 'petals')
H = PX * 1.18; W = PX
def sprite(p):
    b = p['name']; t, s = faces(b); sw, sh = 2 * W + 2, int(W + H + 4); im = np.zeros((sh, sw, 4), np.float32)
    if any(c in b for c in CROSS) and not b.endswith(('block', 'leaves')):
        q = Image.fromarray(tex(s).astype(np.uint8)).resize((int(W * 1.2), int(W * 1.2)), 0); a = np.asarray(q).astype(np.float32).copy(); a[..., :3] *= tint(b, 's')
        y0 = sh - a.shape[0] - W // 2 - 1; x0 = (sw - a.shape[1]) // 2; im[y0:y0 + a.shape[0], x0:x0 + a.shape[1]] = a; return im
    ys, xs = np.mgrid[0:sh, 0:sw].astype(np.float32); ox, oy = W + .5, H + 1
    for (x0, y0, z0, x1, y1, z1) in boxes(p):
        # screen: sx = (x - z) * W, sy = (x + z) * W/2 - y * H
        for face, light in (('t', 1.0), ('z', .82), ('x', .64)):
            u = (xs - ox) / W; v = (ys - oy)
            if face == 't':
                q = (v + y1 * H) / (W / 2); x = (u + q) / 2; z = (q - u) / 2; ok = (x >= x0) & (x < x1) & (z >= z0) & (z < z1); tu, tv, tt = x, z, t
            elif face == 'z':
                x = u + z1; y = ((x + z1) * W / 2 - v) / H; ok = (x >= x0) & (x < x1) & (y >= y0) & (y < y1); tu, tv, tt = x, 1 - y, s
            else:
                z = x1 - u; y = ((x1 + z) * W / 2 - v) / H; ok = (z >= z0) & (z < z1) & (y >= y0) & (y < y1); tu, tv, tt = 1 - z, 1 - y, s
            if b.endswith('door') and not b.endswith('trapdoor'): tt = f"block/{b}_{'top' if p.get('half') == 'upper' else 'bottom'}"
            if b.endswith(('_log', '_wood')) and p.get('axis') in ('x', 'z'):
                ax = p['axis'] if T % 2 == 0 else {'x': 'z', 'z': 'x'}[p['axis']]; tt = t if face == ax else s; 
                if face != ax: tu, tv = (tv, tu) if face != 't' or ax == 'x' else (tu, tv)
            px = tex(tt)[np.clip((tv * 16).astype(int), 0, 15), np.clip((tu * 16).astype(int), 0, 15)].copy()
            px[..., :3] *= np.array(tint(b, face)) * light
            if b == 'water': px[..., 3] = 210
            m = ok & (px[..., 3] > 20)
            al = (px[..., 3:] / 255)[m]; im[m] = np.concatenate([px[..., :3][m] * al + im[..., :3][m] * (1 - al), np.maximum(px[..., 3:][m], im[..., 3:][m])], 1)
    return im
def main():
    d = json.load(open(A[1])); P = d['palette']; bl = np.array(d['blocks']); w, dd = d['w'], d['d']
    if '--crop' in A:
        x0, z0, x1, z1 = map(int, opt('--crop', None, 4)); bl = bl[(bl[:, 0] >= x0) & (bl[:, 0] <= x1) & (bl[:, 2] >= z0) & (bl[:, 2] <= z1)]; bl[:, 0] -= x0; bl[:, 2] -= z0; w, dd = x1 - x0 + 1, z1 - z0 + 1
    soil = np.array([p['name'] in ('grass_block', 'dirt', 'stone', 'sand', 'gravel', 'deepslate', 'andesite', 'granite', 'diorite', 'sandstone', 'water') for p in P])
    tops = {}
    for x, y, z, n in bl[np.lexsort((bl[:, 1],))]:
        if soil[n]: tops[(x, z)] = y
    deep = int(opt('--deep', [5])[0]); bl = bl[[tops.get((x, z), -99) - deep <= y for x, y, z, n in bl]]
    if '--notrees' in A: bl = bl[[not P[n]['name'].endswith(('_leaves', 'mushroom_block')) for x, y, z, n in bl]]
    for _ in range(T): bl[:, 0], bl[:, 2] = dd - 1 - bl[:, 2].copy(), bl[:, 0].copy(); w, dd = dd, w
    lo, hi = bl[:, 1].min(), bl[:, 1].max()
    lo = max(lo, int(np.percentile(bl[:, 1], 1)) - 3); bl = bl[bl[:, 1] >= lo]
    order = np.lexsort((bl[:, 1], bl[:, 0] + bl[:, 2])); bl = bl[order]
    IW, IH = int((w + dd) * W + 40), int((w + dd) * W / 2 + (hi - lo + 2) * H + 60); out = np.zeros((IH, IW, 3), np.float32); out[:] = (176, 205, 240)
    sp = {}
    for x, y, z, n in bl:
        if n not in sp: sp[n] = sprite(P[n])
        s = sp[n]; sx = int((x - z) * W + dd * W + 10); sy = int((x + z) * W / 2 - (y - lo) * H + (hi - lo + 1) * H + 10); h, q = s.shape[:2]
        if sy < 0 or sx < 0 or sy + h > IH or sx + q > IW: continue
        a = s[..., 3:] / 255; out[sy:sy + h, sx:sx + q] = s[..., :3] * a + out[sy:sy + h, sx:sx + q] * (1 - a)
    im = Image.fromarray(out.clip(0, 255).astype(np.uint8)); m = int(opt('--max', [1800])[0])
    if im.width > m: im = im.resize((m, int(im.height * m / im.width)), Image.LANCZOS)
    im.save(A[2]); print(im.size, len(bl))
main()
