"""Turns the Overture Maps building outlines into src/buildings.json.

The outlines (about 240 KB) come from:
    pip install overturemaps        (this also brings shapely, used here)
    overturemaps download --bbox=42.980023,36.868448,42.988363,36.872007 -f geojson --type=building -o buildings.geojson
Then, after fetch-street.py and fetch-streets.py:
    python3 scripts/prepare-buildings.py buildings.geojson

Real: the outlines and the height of the two towers. Guessed: the houses under "guessed",
which fill front-row stretches where aerial pictures show roofs but the map has no outline.
"""
import json, math, pathlib, random, sys

from shapely.affinity import translate
from shapely.geometry import LineString, Point, Polygon
from shapely.geometry.polygon import orient

SRC = pathlib.Path(__file__).resolve().parent.parent / 'src'
LAT0, LON0 = 36.8682159, 42.9787272  # same origin as street-data.json
KX = 111320 * math.cos(math.radians(LAT0))
# The machine-detected outlines sit a little south of their streets. Metres east, south.
SHIFT = {'Microsoft ML Buildings': (1.25, -2.5)}
SETBACK = 7.0  # nearest a wall may stand to the middle of the ride street
SIDE = 3.5     # the same for the other streets
BEYOND = 150   # the ride street carries on straight this far past both ends (RUN_OFF in traffic.js)
# Open ground beside the ride street, judged from aerial pictures:
# side (+1 right, -1 left), from, to (metres along the street), what is there.
OPEN = [
    [-1, 94, 106, 'trees'], [-1, 140, 168, 'trees'], [1, 205, 228, 'trees'],
    [1, 228, 272, 'lawn'],  # a garden behind a low wall
    [1, 278, 328, 'park'], [-1, 316, 354, 'park'],
    [-1, 231, 261, 'lot'], [1, 336, 388, 'lot'], [1, 412, 450, 'lot'],  # bare ground
    [1, 451, 500, 'forecourt'],  # paved, with the building standing well back
]

street = json.loads((SRC / 'street-data.json').read_text())
ways = [LineString(w['points']) for w in json.loads((SRC / 'streets.json').read_text())['ways'] if not w['main']]
LINE = [(x, z) for x, _, z in street['points']]
STEP = street['step']
LENGTH = (len(LINE) - 1) * STEP


def at(s, offset=0):
    """Same maths as street.js."""
    i = max(0, min(len(LINE) - 2, int(s // STEP)))
    (ax, az), (bx, bz) = LINE[i], LINE[i + 1]
    size = math.hypot(bx - ax, bz - az)
    tx, tz = (bx - ax) / size, (bz - az) / size
    along = (s / STEP - i) * size
    return (ax + tx * along - tz * offset, az + tz * along + tx * offset)


def beside(line, x, z, reach=(0, 0)):
    """Nearest place on a polyline: (distance, sideways offset, unit vector to its right, segment number)."""
    best = None
    for i in range(len(line) - 1):
        (ax, az), (bx, bz) = line[i], line[i + 1]
        size = math.hypot(bx - ax, bz - az)
        if size == 0:
            continue
        tx, tz = (bx - ax) / size, (bz - az) / size
        lo = -reach[0] if i == 0 else 0
        hi = size + (reach[1] if i == len(line) - 2 else 0)
        t = max(lo, min(hi, (x - ax) * tx + (z - az) * tz))
        dist = math.hypot(x - ax - tx * t, z - az - tz * t)
        if best is None or dist < best[0]:
            best = (dist, (x - ax) * -tz + (z - az) * tx, (-tz, tx), i)
    return best


def outline(poly, every=1.0):
    ring = list(poly.exterior.coords)
    for (ax, az), (bx, bz) in zip(ring, ring[1:]):
        n = max(1, int(math.hypot(bx - ax, bz - az) / every))
        for i in range(n):
            yield ax + (bx - ax) * i / n, az + (bz - az) * i / n


def intrusion(poly, line, gap, reach=(0, 0)):
    """How far the polygon reaches into the corridor, and the direction that leads out."""
    c = poly.representative_point()
    _, off, right, _ = beside(line, c.x, c.y, reach)
    side = 1 if off >= 0 else -1
    worst = 0
    for x, z in outline(poly):
        dist, o, _, _ = beside(line, x, z, reach)
        if dist < gap + 12:
            worst = max(worst, gap - side * o)
    if worst == 0 and poly.distance(LineString(line)) < gap - 0.05:  # the line clips a corner between samples
        worst = gap - poly.distance(LineString(line))
    return worst, (side * right[0], side * right[1])


def clear(poly):
    """Moves a polygon out of every street. Returns (polygon, metres moved) or (None, reason)."""
    moved = 0
    for _ in range(4):
        pushes = [(*intrusion(poly, LINE, SETBACK, (BEYOND, BEYOND)), 8, 'ride street')]
        pushes += [(*intrusion(poly, list(w.coords), SIDE), 5, 'side street')
                   for w in ways if poly.distance(w) < SIDE]
        depth, (dx, dz), limit, name = max(pushes, key=lambda p: p[0])
        if depth < 0.1:
            return poly, moved
        if depth > limit:
            return None, f'on the {name}'
        poly = translate(poly, dx * (depth + 0.05), dz * (depth + 0.05))
        moved += depth
    return None, 'squeezed between streets'


def clean(ring):
    poly = Polygon(ring).simplify(0.5)
    if not poly.is_valid:
        poly = poly.buffer(0)
    if poly.geom_type == 'MultiPolygon':
        poly = max(poly.geoms, key=lambda p: p.area)
    return poly


def flat(poly):
    """[x, z, x, z, ...], wound so that edge (a, b) faces (-dz, dx), away from the building."""
    ring = list(orient(poly, sign=-1.0).exterior.coords)[:-1]
    return [round(v, 1) for p in ring for v in p]


def main(path):
    features = json.loads(pathlib.Path(path).read_text())['features']
    real, towers, dropped, pushes = [], [], {}, []
    for f in features:
        props, geometry = f['properties'], f['geometry']
        polygons = [geometry['coordinates']] if geometry['type'] == 'Polygon' else geometry['coordinates']
        dx, dz = SHIFT.get(props['sources'][0]['dataset'], (0, 0))
        for rings in polygons:
            poly = clean([((lon - LON0) * KX + dx, -(lat - LAT0) * 110950 + dz) for lon, lat, *_ in rings[0]])
            if poly.area < 12:
                dropped['tiny'] = dropped.get('tiny', 0) + 1
                continue
            if props.get('height'):  # the towers past the far end: left exactly where they are mapped
                towers.append({'ring': flat(poly), 'height': props['height'], 'floors': props.get('num_floors')})
                continue
            poly, result = clear(poly)
            if poly is None:
                dropped[result] = dropped.get(result, 0) + 1
                continue
            if result:
                pushes.append(result)
            real.append(poly)

    # Guessed houses where the front row has no outline.
    rand = random.Random(5)
    guessed = []

    def taken(x, z):
        p = Point(x, z)
        return any(q.distance(p) == 0 for q in real)

    def front_at(s, side):
        return next((o / 2 for o in range(14, 37) if taken(*at(s, side * o / 2))), None)  # 7 to 18 m out

    for side in (1, -1):
        fronts = [front_at(s, side) for s in range(int(LENGTH) + 1)]

        def open_at(s):
            return next((kind for on, a, b, kind in OPEN if on == side and a <= s <= b), None)

        def wanted(s):
            return (fronts[s] is None
                    and not any(on == side and abs(j - s) < 4.5 for j, on in street['junctions'])
                    and open_at(s) in (None, 'forecourt'))

        def fits(house):
            return (house.is_valid and all(house.distance(q) > 0.6 for q in real + guessed)
                    and all(house.distance(w) > SIDE for w in ways)
                    and intrusion(house, LINE, SETBACK, (BEYOND, BEYOND))[0] < 0.1)

        s = 0
        while s <= LENGTH - 6:
            end = s
            while end < LENGTH and wanted(end):
                end += 1
            room = end - s
            if room < 6:
                s = max(end, s + 1)
                continue
            near = sorted(f for f in fronts[max(0, s - 40):s + 40] if f is not None)
            front = max(8.0, min(12.0, near[len(near) // 2] if near else 9.0))
            sizes = [(min(rand.uniform(7, 12), room), front, rand.uniform(8, 11)), (min(8, room), front, 7)]
            if open_at(s) == 'forecourt':
                sizes = [(min(14, room), 19.0, 11), (min(9, room), 19.0, 8)]
            for length, near_edge, depth in sizes:  # try smaller where a full house does not fit
                house = Polygon([at(s, side * near_edge), at(s + length, side * near_edge),
                                 at(s + length, side * (near_edge + depth)), at(s, side * (near_edge + depth))])
                if fits(house):
                    guessed.append(house)
                    s += int(length + rand.uniform(1, 3))
                    break
            else:
                s += 2
        covered = sum(1 for s, f in enumerate(fronts) if f is not None) / len(fronts)
        print(f'side {side:+d}: real outlines stand within 18 m along {covered:.0%} of the street')

    out = {'licence': 'ODbL 1.0, (c) OpenStreetMap contributors, Overture Maps Foundation; '
                      'outlines mostly from Microsoft ML Buildings',
           'real': [flat(p) for p in real], 'towers': towers, 'guessed': [flat(p) for p in guessed], 'open': OPEN}
    target = SRC / 'buildings.json'
    target.write_text(json.dumps(out, separators=(',', ':')))
    print(f'{len(features)} outlines read: {len(real)} kept, {len(towers)} towers, dropped {dropped}')
    if pushes:
        print(f'{len(pushes)} moved off a street, median {sorted(pushes)[len(pushes) // 2]:.1f} m, most {max(pushes):.1f} m')
    print(f'{len(guessed)} guessed houses; {target.stat().st_size // 1000} KB')


main(sys.argv[1])
