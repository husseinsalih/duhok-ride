"""Fetches the street from OpenStreetMap and SRTM heights into src/street-data.json.
To use another street, change WAY. Run: python3 scripts/fetch-street.py"""
import json, math, pathlib, subprocess

WAY, LENGTH, STEP = 192769859, 500, 2   # Nawroz Road, Duhok; metres
AGENT = 'bike-game-mapper/0.1'

def get(url, *args):
    out = subprocess.run(['curl', '-sS', '--fail', '-m', '90', '-A', AGENT, url, *args],
                         capture_output=True, text=True, check=True).stdout
    return json.loads(out)

def overpass(query):
    return get('https://overpass-api.de/api/interpreter', '--data-urlencode', 'data=[out:json][timeout:60];' + query)['elements']

els = overpass(f'way({WAY})->.s;.s out geom;way(around.s:30)["highway"~"^(primary|secondary|tertiary|residential|unclassified|service)$"];out geom;')
main = next(e for e in els if e['id'] == WAY)['geometry']
lat0, lon0 = main[0]['lat'], main[0]['lon']
KX = 111320 * math.cos(math.radians(lat0))
xz = lambda p: ((p['lon'] - lon0) * KX, -(p['lat'] - lat0) * 110950)   # x east, z south

def resample(pts, step):
    out, carry = [pts[0]], 0.0
    for (ax, az), (bx, bz) in zip(pts, pts[1:]):
        d = math.hypot(bx - ax, bz - az)
        t = step - carry
        while t <= d:
            out.append((ax + (bx - ax) * t / d, az + (bz - az) * t / d))
            t += step
        carry = (carry + d) % step
    return out

def smooth(seq, r):
    return [sum(seq[max(0, i - r):i + r + 1]) / len(seq[max(0, i - r):i + r + 1]) for i in range(len(seq))]

full = resample([xz(p) for p in main], STEP)
n = LENGTH // STEP + 1
turn = lambda i: math.atan2(full[i + 1][0] - full[i][0], full[i + 1][1] - full[i][1])
def bendiness(s):
    return sum(abs(math.remainder(turn(i + 5) - turn(i), math.tau)) for i in range(s, s + n - 6, 5))
start = max(range(len(full) - n + 1), key=bendiness)
part = full[start:start + n]
pts = list(zip(smooth([p[0] for p in part], 3), smooth([p[1] for p in part], 3)))

# Heights every 20 m from SRTM (30 m grid), smoothed because it is noisy in towns.
idx = list(range(0, len(pts), 10))
ll = '|'.join(f'{lat0 - pts[i][1] / 110950:.6f},{lon0 + pts[i][0] / KX:.6f}' for i in idx)
ele = [r['elevation'] for r in get(f'https://api.opentopodata.org/v1/srtm30m?locations={ll}')['results']]
ele = smooth(smooth(ele, 3), 3)
heights = []
for i in range(len(pts)):
    a, t = divmod(i, 10)
    b = min(a + 1, len(ele) - 1)
    heights.append(ele[a] + (ele[b] - ele[a]) * t / 10 - ele[0])

# Side streets: where they join, and on which side (+1 = right when riding from the start).
junctions = []
for e in els:
    if e['id'] == WAY:
        continue
    g = [xz(p) for p in e['geometry']]
    for j, (x, z) in enumerate(g):
        i = min(range(len(pts)), key=lambda k: math.hypot(pts[k][0] - x, pts[k][1] - z))
        if math.hypot(pts[i][0] - x, pts[i][1] - z) > 8:
            continue
        k = min(i, len(pts) - 2)
        tx, tz = pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]
        for ox, oz in [g[m] for m in (j - 1, j + 1) if 0 <= m < len(g)]:
            cross = tx * (oz - z) - tz * (ox - x)
            if abs(cross) > 3 * STEP:
                junctions.append([i * STEP, 1 if cross > 0 else -1])

data = {'way': WAY, 'step': STEP,
        'points': [[round(x, 2), round(h, 2), round(z, 2)] for (x, z), h in zip(pts, heights)],
        'junctions': sorted(map(list, {tuple(j) for j in junctions}))}
pathlib.Path(__file__).parent.parent.joinpath('src/street-data.json').write_text(json.dumps(data, separators=(',', ':')))
grades = [(b - a) / STEP * 100 for a, b in zip(heights, heights[1:])]
print('window starts', start * STEP, 'm of', len(full) * STEP, '| total bend deg', round(math.degrees(bendiness(start))))
print('height range', round(min(heights), 1), round(max(heights), 1), '| grade %', round(min(grades), 1), round(max(grades), 1), '| junctions', len(data['junctions']))
print('end offset east', round(pts[-1][0] - pts[0][0]), 'north', round(-(pts[-1][1] - pts[0][1])))
