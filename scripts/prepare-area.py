"""Turns the map data of the ride's 1 km square into src/area.json: the ground's heights, the
streets, the building outlines, shop signs by trade and the roads the cars follow.

The raw data lives in data-raw/area/ (not in git). To fetch it again, with BBOX
42.9782,36.8665,42.9894,36.8755 (west,south,east,north):
    pip install overturemaps       (this also brings shapely, used here)
    overturemaps download --bbox=BBOX -f geojson --type=building -o area-buildings.geojson
    overturemaps download --bbox=BBOX -f geojson --type=place -o area-places.geojson
    Overpass API: way["highway"](36.8665,42.9782,36.8755,42.9894);out tags geom;  -> area-streets.json
    https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/X/Y.png (X 2536-2537, Y 1595-1596)
        -> terrain/12-X-Y.png
Then:  python3 scripts/prepare-area.py data-raw/area

Also reads src/street-data.json and src/buildings.json: the hand-checked details of the first
500 m of Nawroz Road (parks and empty lots judged from aerial pictures, 15 guessed houses,
the two towers), which are carried over.
"""
import array, base64, collections, json, math, pathlib, struct, sys, zlib

from shapely.geometry import LineString, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

SRC = pathlib.Path(__file__).resolve().parent.parent / 'src'
RAW = pathlib.Path(sys.argv[1])
LAT0, LON0 = 36.8682159, 42.9787272  # the same origin as street-data.json
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110950
BBOX = (42.9782, 36.8665, 42.9894, 36.8755)


def xz(lon, lat):  # metres: x east, z south
    return ((lon - LON0) * KX, -(lat - LAT0) * KY)


X0, Z1 = xz(BBOX[0], BBOX[1])
X1, Z0 = xz(BBOX[2], BBOX[3])
first = json.loads((SRC / 'street-data.json').read_text())
old = json.loads((SRC / 'buildings.json').read_text())
STRETCH = [(p[0], p[2]) for p in first['points']]  # every 2 m along the first 500 m


def smoothstep(a, b, v):
    t = max(0.0, min(1.0, (v - a) / (b - a)))
    return t * t * (3 - 2 * t)


# ---- streets ----
HALF = {'primary': 5, 'primary_link': 3, 'secondary': 4.5, 'secondary_link': 3, 'tertiary': 4,
        'tertiary_link': 3, 'unclassified': 3, 'residential': 3, 'living_street': 2.5, 'service': 2.2}
RANK = {'primary': 4, 'primary_link': 3, 'secondary': 3, 'secondary_link': 2, 'tertiary': 2,
        'tertiary_link': 2, 'unclassified': 1, 'residential': 1, 'living_street': 0, 'service': 0}


def clip(points):
    """The parts of a line that lie inside the square."""
    pieces, piece = [], []
    for (ax, az), (bx, bz) in zip(points, points[1:]):
        t0, t1 = 0.0, 1.0
        dx, dz = bx - ax, bz - az
        for p, q in ((-dx, ax - X0), (dx, X1 - ax), (-dz, az - Z0), (dz, Z1 - az)):
            if p == 0:
                if q < 0:
                    t0, t1 = 1.0, 0.0
            elif p < 0:
                t0 = max(t0, q / p)
            else:
                t1 = min(t1, q / p)
        if t0 > t1:
            if len(piece) > 1:
                pieces.append(piece)
            piece = []
            continue
        a = (ax + dx * t0, az + dz * t0) if t0 > 0 else (ax, az)
        b = (ax + dx * t1, az + dz * t1) if t1 < 1 else (bx, bz)
        if not piece:
            piece = [a]
        piece.append(b)
        if t1 < 1:
            pieces.append(piece)
            piece = []
    if len(piece) > 1:
        pieces.append(piece)
    return pieces


key = lambda p: (round(p[0], 2), round(p[1], 2))  # OpenStreetMap ways that meet share a point
roads = []
for e in json.loads((RAW / 'area-streets.json').read_text())['elements']:
    tags = e['tags']
    kind = tags.get('highway')
    if kind not in HALF or tags.get('tunnel') == 'yes' or tags.get('bridge') == 'yes':
        continue  # one height for each place on the map cannot hold two levels
    line = [xz(p['lon'], p['lat']) for p in e['geometry']]
    if tags.get('oneway') == '-1':
        line.reverse()
    oneway = tags.get('oneway') in ('yes', '-1') or tags.get('junction') == 'roundabout'
    half = HALF[kind]
    if tags.get('lanes', '').isdigit():
        half = min(6, max(2.5 if oneway else half, int(tags['lanes']) * 1.7))
    name = tags.get('name', '')
    english = tags.get('name:en') or (name if name.isascii() else '')
    kurdish = tags.get('name:ku') or tags.get('name:ckb') or ('' if name.isascii() else name)
    if english in ('Buna Company', 'Satan Alley'):  # a business, and a spelling that reads as another word
        english = ''
    for piece in clip(line):
        roads.append({'kind': kind, 'half': half, 'oneway': oneway, 'rank': RANK[kind],
                      'name': (english, kurdish), 'way': e['id'], 'points': piece})

# Keep what can be reached from Nawroz Road.
parent = {}


def root(k):
    while parent.setdefault(k, k) != k:
        parent[k] = parent[parent[k]]
        k = parent[k]
    return k


for r in roads:
    for a, b in zip(r['points'], r['points'][1:]):
        parent[root(key(a))] = root(key(b))
home = root(key(next(r for r in roads if r['way'] == 192769859)['points'][0]))
length = lambda line: sum(math.dist(a, b) for a, b in zip(line, line[1:]))
dropped = sum(length(r['points']) for r in roads if root(key(r['points'][0])) != home)
roads = [r for r in roads if root(key(r['points'][0])) == home]
print(f"streets: {len(roads)} pieces, {sum(length(r['points']) for r in roads) / 1000:.1f} km; "
      f'left out as unreachable: {dropped:.0f} m')


# ---- heights ----
def read_png(path):
    data = path.read_bytes()
    i, packed = 8, b''
    while i < len(data):
        size = struct.unpack('>I', data[i:i + 4])[0]
        kind, body = data[i + 4:i + 8], data[i + 8:i + 8 + size]
        i += 12 + size
        if kind == b'IHDR':
            w, h, _, colour = struct.unpack('>IIBB', body[:10])
        if kind == b'IDAT':
            packed += body
    bpp = {2: 3, 6: 4}[colour]
    raw, out, above, p = zlib.decompress(packed), bytearray(), bytearray(w * bpp), 0
    for _ in range(h):
        f, row = raw[p], bytearray(raw[p + 1:p + 1 + w * bpp])
        p += 1 + w * bpp
        for k in range(len(row)):
            a = row[k - bpp] if k >= bpp else 0
            b = above[k]
            c = above[k - bpp] if k >= bpp else 0
            if f == 1:
                row[k] = (row[k] + a) & 255
            elif f == 2:
                row[k] = (row[k] + b) & 255
            elif f == 3:
                row[k] = (row[k] + (a + b) // 2) & 255
            elif f == 4:
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                row[k] = (row[k] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        out += row
        above = row
    return out, bpp


tiles = {(x, y): read_png(RAW / 'terrain' / f'12-{x}-{y}.png') for x in (2536, 2537) for y in (1595, 1596)}


def above_sea(x, z):
    lon, lat = LON0 + x / KX, LAT0 - z / KY
    px = (lon + 180) / 360 * 4096 * 256 - 0.5
    py = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 4096 * 256 - 0.5

    def at(i, j):
        data, bpp = tiles[(i // 256, j // 256)]
        k = ((j % 256) * 256 + i % 256) * bpp
        return data[k] * 256 + data[k + 1] + data[k + 2] / 256 - 32768

    i, j = int(px), int(py)
    fx, fy = px - i, py - j
    return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy


BASE = above_sea(*STRETCH[0])  # height 0 is where the ride starts
STEP, EDGE = 5, 100  # metres between heights, and how far they run past the square
GX0, GZ0 = math.floor(X0 - EDGE), math.floor(Z0 - EDGE)
NX, NZ = math.ceil((X1 + EDGE - GX0) / STEP) + 1, math.ceil((Z1 + EDGE - GZ0) / STEP) + 1
terrain = [[above_sea(GX0 + i * STEP, GZ0 + j * STEP) - BASE for i in range(NX)] for j in range(NZ)]


def blur(grid, sigma):
    reach = int(sigma * 3)
    weights = [math.exp(-k * k / (2 * sigma * sigma)) for k in range(-reach, reach + 1)]
    total = sum(weights)
    weights = [w / total for w in weights]
    def pass_(rows):
        out = []
        for row in rows:
            padded = [row[0]] * reach + row + [row[-1]] * reach
            out.append([sum(w * v for w, v in zip(weights, padded[i:i + 2 * reach + 1])) for i in range(len(row))])
        return out
    turned = [list(c) for c in zip(*pass_(grid))]
    return [list(c) for c in zip(*pass_(turned))]


smooth = blur(terrain, 4)  # the data is about 30 m apart, with rooftops in it


def bilinear(grid, x, z):
    u = max(0.0, min(NX - 1.001, (x - GX0) / STEP))
    v = max(0.0, min(NZ - 1.001, (z - GZ0) / STEP))
    i, j = int(u), int(v)
    fx, fz = u - i, v - j
    return ((grid[j][i] * (1 - fx) + grid[j][i + 1] * fx) * (1 - fz)
            + (grid[j + 1][i] * (1 - fx) + grid[j + 1][i + 1] * fx) * fz)


# Each road gets its own gentle profile: samples every 5 m, smoothed along the road and kept
# to a grade a bike can climb. The ground near a road then takes the road's height.
samples, joins, half_at = {}, {}, {}
for r in roads:
    line = []
    for a, b in zip(r['points'], r['points'][1:]):
        n = max(1, math.ceil(math.dist(a, b) / STEP))
        line += [(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n) for k in range(n)]
    line.append(r['points'][-1])
    for p in line:
        samples.setdefault(key(p), p)
        half_at[key(p)] = max(half_at.get(key(p), 0), r['half'])
    for a, b in zip(line, line[1:]):
        if key(a) != key(b):
            joins[tuple(sorted((key(a), key(b))))] = math.dist(a, b)
height = {k: bilinear(smooth, *p) for k, p in samples.items()}
near = collections.defaultdict(list)
for a, b in joins:
    near[a].append(b)
    near[b].append(a)
for _ in range(60):
    height = {k: 0.5 * h + 0.5 * sum(height[n] for n in near[k]) / len(near[k]) if near[k] else h
              for k, h in height.items()}
STEEPEST = 0.11
for _ in range(2000):
    worst = 0.0
    for (a, b), d in joins.items():
        rise = height[b] - height[a]
        over = abs(rise) - STEEPEST * d
        if over > 1e-4:
            move = math.copysign(over / 2, rise)
            height[a] += move
            height[b] -= move
            worst = max(worst, over)
    if worst < 0.01:
        break

cells = collections.defaultdict(list)
for k, (x, z) in samples.items():
    cells[(int(x // 20), int(z // 20))].append((x, z, height[k], half_at[k]))
ground = []
for j in range(NZ):
    row = []
    for i in range(NX):
        x, z = GX0 + i * STEP, GZ0 + j * STEP
        total = weight = 0.0
        closest, half = 1e9, 0
        for cx in range(int(x // 20) - 1, int(x // 20) + 2):
            for cz in range(int(z // 20) - 1, int(z // 20) + 2):
                for sx, sz, h, w in cells.get((cx, cz), ()):
                    d = math.hypot(sx - x, sz - z)
                    if d > 22:
                        continue
                    if d - w < closest - half:
                        closest, half = d, w
                    k = 1 / (d * d + 3) ** 2
                    total += h * k
                    weight += k
        h = smooth[j][i]
        if weight:
            t = smoothstep(half + 3.5, half + 18, closest)
            h = total / weight * (1 - t) + h * t
        # Past the square the ground turns back into the raw terrain, to meet the mountains.
        out = max(X0 - x - STEP, x - X1 - STEP, Z0 - z - STEP, z - Z1 - STEP, 0) / (EDGE - STEP)
        h += (terrain[j][i] - h) * min(1.0, out)
        row.append(h)
    ground.append(row)


def corners(x, z):  # the three heights a point takes its own from, and their shares
    u, v = (x - GX0) / STEP, (z - GZ0) / STEP
    i, j = int(u), int(v)
    fx, fz = u - i, v - j
    if fx + fz <= 1:  # the same triangles as createHeights in src/area.js
        return ((j, i, 1 - fx - fz), (j, i + 1, fx), (j + 1, i, fz))
    return ((j, i + 1, 1 - fz), (j + 1, i, 1 - fx), (j + 1, i + 1, fx + fz - 1))


def surface(x, z):
    return sum(w * ground[j][i] for j, i, w in corners(x, z))


# Where two roads at different heights run close, the blend can still be too steep: ease it,
# checking every metre of every street.
ends = []
for r in roads:
    for (ax, az), (bx, bz) in zip(r['points'], r['points'][1:]):
        n = max(1, round(math.dist((ax, az), (bx, bz))))
        marks = [(ax + (bx - ax) * k / n, az + (bz - az) * k / n) for k in range(n + 1)]
        ends += [(corners(*a), corners(*b), math.dist(a, b)) for a, b in zip(marks, marks[1:]) if math.dist(a, b) > 0.3]
for _ in range(600):
    worst = 0.0
    for first_end, second_end, d in ends:
        rise = sum(w * ground[j][i] for j, i, w in second_end) - sum(w * ground[j][i] for j, i, w in first_end)
        over = abs(rise) - 0.125 * d
        if over > 0:
            worst = max(worst, over / d)
            change = collections.defaultdict(float)
            for j, i, w in second_end:
                change[(j, i)] += w
            for j, i, w in first_end:
                change[(j, i)] -= w
            norm = sum(w * w for w in change.values())
            if norm > 1e-9:
                for (j, i), w in change.items():
                    ground[j][i] -= math.copysign(over, rise) * w / norm
    if worst < 0.01:
        break

grades = sorted(abs(surface(*samples[b]) - surface(*samples[a])) / d for (a, b), d in joins.items() if d > 1)
print('road grades in percent: median %.1f, 95th %.1f, 99th %.1f, worst %.1f' % tuple(
    100 * grades[min(len(grades) - 1, int(len(grades) * q))] for q in (0.5, 0.95, 0.99, 1)))
print('ground height range', round(min(map(min, ground)), 1), 'to', round(max(map(max, ground)), 1))

# ---- parks, lawns and empty lots on the first 500 m ----
def beside(s, offset):  # a place beside the first stretch: s along it, offset to the right
    i = max(0, min(len(STRETCH) - 2, int(s / 2)))
    (ax, az), (bx, bz) = STRETCH[i], STRETCH[i + 1]
    d = math.dist((ax, az), (bx, bz))
    tx, tz = (bx - ax) / d, (bz - az) / d
    along = (s / 2 - i) * d
    return (ax + tx * along - tz * offset, az + tz * along + tx * offset)


REACH = {'trees': (7.3, 15), 'lawn': (7.3, 18), 'park': (7.3, 18), 'lot': (8, 17), 'forecourt': (7, 18.5)}
open_ground = []
for side, a, b, kind in old['open']:
    inner, outer = REACH[kind]
    marks = [a + (b - a) * k / max(1, round((b - a) / 4)) for k in range(max(1, round((b - a) / 4)) + 1)]
    edges = [[beside(s, side * out) for s in marks] for out in (inner, outer)]
    open_ground.append((kind, Polygon(edges[0] + edges[1][::-1]).buffer(0), edges))

# ---- buildings ----
SHIFT = {'Microsoft ML Buildings': (0.0, -0.5)}  # where fewest outlines lie across a street
outlines = []
for f in json.loads((RAW / 'area-buildings.geojson').read_text())['features']:
    dx, dz = SHIFT.get(f['properties']['sources'][0]['dataset'], (0, 0))
    ring = [xz(lon, lat) for lon, lat, *_ in f['geometry']['coordinates'][0]]
    outlines.append((Polygon([(x + dx, z + dz) for x, z in ring]).buffer(0), Polygon(ring).buffer(0)))
middles = unary_union([LineString(r['points']).buffer(1) for r in roads])
print('outlines over a street middle: shifted %d, as they came %d' % (
    sum(p.intersects(middles) for p, _ in outlines), sum(p.intersects(middles) for _, p in outlines)))

# Nothing may stand in a street, or on the pavement of a main road.
keep_off = unary_union([LineString(r['points']).buffer(r['half'] + (2.7 if r['rank'] >= 2 else 0.5)) for r in roads])
towers = [Polygon(list(zip(t['ring'][0::2], t['ring'][1::2]))) for t in old['towers']]
greens = unary_union([p for kind, p, _ in open_ground if kind in ('park', 'lawn')])
buildings, taken = [], []


def keep(polygon, smallest):
    cut = polygon.difference(keep_off)
    parts = list(getattr(cut, 'geoms', [cut]))
    best = max(parts, key=lambda g: g.area, default=None)
    if best is None or best.is_empty or best.area < smallest or best.area < 0.35 * polygon.area:
        return
    if any(best.intersects(t) for t in towers) or best.intersection(greens).area > 0.5 * best.area:
        return
    shape = orient(Polygon(best.exterior).simplify(0.4), -1.0)  # walls face outwards
    if shape.is_empty or len(shape.exterior.coords) < 4:
        return
    buildings.append([round(v, 1) for p in shape.exterior.coords[:-1] for v in p])
    taken.append(shape)


for polygon, _ in outlines:
    for part in getattr(polygon, 'geoms', [polygon]):
        keep(part, 16)
real = len(buildings)
placed = unary_union(taken)
for flat in old['guessed']:
    guess = Polygon(list(zip(flat[0::2], flat[1::2])))
    if guess.intersection(placed).area < 0.25 * guess.area:
        keep(guess, 16)
print(f'buildings: {real} outlines and {len(buildings) - real} guessed, of {len(outlines)} outlines')

# ---- shop signs by trade, from the places. No names, numbers or links are kept. ----
TRADE = {  # index into SIGNS in src/text.js
    'bakery': 0, 'pharmacy': 1, 'drugstore': 1, 'cafe': 2, 'coffee_shop': 2, 'restaurant': 3,
    'convenience_store': 4, 'grocery_store': 4, 'supermarket': 4, 'electronics_store': 5,
    'mobile_phone_store': 5, 'fashion_and_apparel_store': 6, 'clothing_store': 6, 'dessert_shop': 7,
    'health_care': 8, 'walk_in_clinic': 8, 'outpatient_care_facility': 8, 'hospital': 8,
    'hotel': 9, 'personal_or_beauty_service': 10, 'personal_care_and_beauty_store': 10,
    'college_university': 11, 'specialty_school': 11, 'education': 11,
}
shops = []
for f in json.loads((RAW / 'area-places.geojson').read_text())['features']:
    p = f['properties']
    trade = TRADE.get(p.get('basic_category'))
    x, z = xz(*f['geometry']['coordinates'][:2])
    if trade is not None and (p.get('confidence') or 0) >= 0.45 and X0 < x < X1 and Z0 < z < Z1:
        shops.append([round(x, 1), round(z, 1), trade])
print('shop signs from the map:', len(shops))


# ---- roads the cars follow: long main roads that do not cross one another ----
def chains(pieces, oneway):
    left = [list(p) for p in pieces]
    while left:
        chain = left.pop(0)
        grew = True
        while grew:
            grew = False
            for i, other in enumerate(left):
                if key(chain[-1]) == key(other[0]):
                    chain += other[1:]
                elif key(chain[0]) == key(other[-1]):
                    chain = other[:-1] + chain
                elif not oneway and key(chain[-1]) == key(other[-1]):
                    chain += other[::-1][1:]
                elif not oneway and key(chain[0]) == key(other[0]):
                    chain = other[::-1][:-1] + chain
                else:
                    continue
                left.pop(i)
                grew = True
                break
        yield chain


groups = collections.defaultdict(list)
for r in roads:
    if r['rank'] >= 2:
        groups[(r['name'][0] or r['name'][1] or r['kind'], r['oneway'])].append(r['points'])
candidates = [(name, oneway, chain) for (name, oneway), pieces in groups.items() for chain in chains(pieces, oneway)]
candidates.sort(key=lambda c: (c[0] != 'Nawroz Road', -length(c[2])))
routes, chosen = [], []
for name, oneway, chain in candidates:
    line = LineString(chain)
    if line.length < 180:
        continue

    def crosses(other):
        meet = line.intersection(other)
        ends = [line.coords[0], line.coords[-1], other.coords[0], other.coords[-1]]
        points = [g for g in getattr(meet, 'geoms', [meet]) if not g.is_empty]
        return any(min(math.dist(c, e) for e in ends) > 8 for g in points for c in g.coords)

    if not any(crosses(other) for other in chosen):
        chosen.append(line)
        routes.append({'oneway': oneway, 'points': [round(v, 1) for p in chain for v in p]})
        print('  cars on', name, round(line.length), 'm', 'one way' if oneway else '')

# ---- save ----
names = sorted({r['name'] for r in roads if any(r['name'])})
i, j = int(8 / 2), int(8 / 2) + 1
tx, tz = STRETCH[j][0] - STRETCH[i][0], STRETCH[j][1] - STRETCH[i][1]
crossings = []
for s in (62, 206, 304):  # zebra crossings on the first stretch, metres from its start
    a, b = beside(s, 0), beside(s + 1, 0)
    crossings.append([round(v, 2) for v in (a[0], a[1], b[0] - a[0], b[1] - a[1])])
cm = struct.pack(f'<{NX * NZ}h', *[round(100 * h) for row in ground for h in row])
area = {
    'licence': 'Streets (c) OpenStreetMap contributors (ODbL). Buildings and places: Overture Maps '
               '(ODbL, CDLA Permissive 2.0). Heights: Terrain Tiles on AWS, SRTM courtesy of the USGS.',
    'square': [round(v, 1) for v in (X0, Z0, X1, Z1)],
    'seaLevel': round(BASE, 1),  # how far height 0 is above the sea
    'heights': {'x0': GX0, 'z0': GZ0, 'step': STEP, 'nx': NX, 'nz': NZ, 'cm': base64.b64encode(cm).decode()},
    'names': names,
    'roads': [{'kind': r['kind'], 'half': r['half'], 'rank': r['rank'], 'oneway': int(r['oneway']),
               'name': names.index(r['name']) if any(r['name']) else -1,
               'points': [round(v, 2) for p in r['points'] for v in p]} for r in roads],
    'buildings': buildings,
    'towers': old['towers'],
    'open': [{'kind': kind, 'inner': [round(v, 1) for c in inner for v in c],
              'outer': [round(v, 1) for c in outer for v in c]} for kind, _, (inner, outer) in open_ground],
    'shops': shops,
    'crossings': crossings,
    'start': [round(v, 2) for v in (*beside(8, 3.1), math.atan2(-tx, -tz))],
    'routes': routes,
}
(SRC / 'area.json').write_text(json.dumps(area, separators=(',', ':'), ensure_ascii=False))
print('wrote src/area.json', (SRC / 'area.json').stat().st_size // 1024, 'KB')

# The land for miles around, only for baking the mountains (scripts/bake-mountains.mjs):
# heights above the ride's start in decimetres, west to east, then north to south.
AROUND, REACH, EVERY = (450, -310), 6810, 15
across = 2 * REACH // EVERY + 1
wide = array.array('h', (round((above_sea(AROUND[0] - REACH + i * EVERY, AROUND[1] - REACH + j * EVERY) - BASE) * 10)
                         for j in range(across) for i in range(across)))
(RAW / 'dem.bin').write_bytes(wide.tobytes())
(RAW / 'dem.json').write_text(json.dumps({'centre': AROUND, 'reach': REACH, 'step': EVERY, 'across': across}))
print('wrote', RAW / 'dem.bin', len(wide) * 2 // 1024, 'KB')
