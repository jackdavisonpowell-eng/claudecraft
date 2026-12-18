"""Draw designs/*.json as small isometric pictures on one sheet. Usage: python tools/render.py out.png a.json b.json ..."""
import json, sys
from PIL import Image, ImageDraw
COL = [('deepslate', (78, 78, 86)), ('copper', (186, 108, 78)), ('glass', (190, 225, 235)), ('pane', (190, 225, 235)), ('torch', (255, 210, 70)), ('lantern', (255, 190, 60)), ('bed', (190, 50, 50)),
       ('dark_oak', (74, 48, 25)), ('spruce_log', (60, 40, 22)), ('spruce', (115, 85, 50)), ('birch_log', (215, 215, 205)), ('birch', (200, 180, 125)),
       ('log', (105, 82, 50)), ('cobble', (125, 125, 125)), ('stone', (140, 140, 140)), ('brick', (150, 90, 75)), ('andesite', (135, 137, 137)),
       ('terracotta', (160, 95, 65)), ('wool', (230, 230, 230)), ('leaves', (70, 120, 50)), ('door', (140, 105, 60)), ('stairs', (150, 110, 62)), ('', (172, 138, 84))]
def col(b): return next(c for k, c in COL if k in b)
def shade(c, f): return tuple(min(255, int(v * f)) for v in c)
S = 11
def draw(path, view):
    d = json.load(open(path)); cells = d['cells']
    W = max(c['x'] for c in cells) + 1; D = max(c['z'] for c in cells) + 1
    im = Image.new('RGB', (520, 470), (236, 240, 243)); g = ImageDraw.Draw(im)
    boxes = []
    for c in cells:
        x, y, z = c['x'], c['y'], c['z']; b = c['block']; f = c.get('facing')
        if view: x, z = W - 1 - x, D - 1 - z; f = {'north': 'south', 'south': 'north', 'east': 'west', 'west': 'east'}.get(f)
        k = col(b)
        if b.endswith('stairs'):
            lo = 0.5 if c.get('half') == 'top' else 0
            boxes.append((x, y + lo, z, 1, .5, 1, k)); hi = .5 - lo
            boxes.append({'north': (x, y + hi, z, 1, .5, .5, k), 'south': (x, y + hi, z + .5, 1, .5, .5, k), 'west': (x, y + hi, z, .5, .5, 1, k)}.get(f, (x + .5, y + hi, z, .5, .5, 1, k)))
        elif 'slab' in b: boxes.append((x, y + (.5 if c.get('half') == 'top' else 0), z, 1, .5, 1, k))
        elif 'torch' in b or 'lantern' in b: boxes.append((x + .4, y, z + .4, .2, .6, .2, k))
        elif 'fence' in b: boxes.append((x + .35, y, z + .35, .3, 1, .3, k))
        elif 'bed' in b: boxes.append((x, y, z, 1, .5, 1, k))
        else: boxes.append((x, y, z, 1, 1, 1, k))
    boxes.sort(key=lambda q: (q[0] + q[2] + q[1] * 1.0, q[1]))
    P = lambda x, y, z: (260 + (x - z) * S * 1.2, 250 + (x + z - (W + D) / 2) * S * .62 - y * S * 1.35 + 60)
    for x, y, z, w, h, l, k in boxes:
        g.polygon([P(x, y + h, z), P(x + w, y + h, z), P(x + w, y + h, z + l), P(x, y + h, z + l)], fill=shade(k, 1.12), outline=shade(k, .7))
        g.polygon([P(x, y, z + l), P(x + w, y, z + l), P(x + w, y + h, z + l), P(x, y + h, z + l)], fill=shade(k, .92), outline=shade(k, .6))
        g.polygon([P(x + w, y, z), P(x + w, y, z + l), P(x + w, y + h, z + l), P(x + w, y + h, z)], fill=shade(k, .74), outline=shade(k, .5))
    g.text((10, 8), f"{d['title']} ({'back' if view else 'front'}) {len(cells)} blocks, problems left: {len(d.get('problems', []))}", fill=(20, 20, 20))
    return im
out, files = sys.argv[1], sys.argv[2:]
sheet = Image.new('RGB', (1040, 470 * len(files)))
for i, f in enumerate(files):
    sheet.paste(draw(f, 0), (0, 470 * i)); sheet.paste(draw(f, 1), (520, 470 * i))
sheet.save(out)
