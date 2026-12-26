"""Fetches the other streets around the ride from OpenStreetMap into src/streets.json.
Run after scripts/fetch-street.py: python3 scripts/fetch-streets.py"""
import json, math, pathlib, subprocess

WAY = 192769859                                   # Nawroz Road
AREA = '36.868448,42.980023,36.872007,42.988363'  # south, west, north, east
KINDS = 'primary|secondary|tertiary|residential|unclassified|service|living_street'
LAT0, LON0 = 36.8682159, 42.9787272               # same origin as src/street-data.json

query = f'[out:json][timeout:60];way["highway"~"^({KINDS})$"]({AREA});out geom;'
out = subprocess.run(['curl', '-sS', '--fail', '-m', '90', '-A', 'bike-game-mapper/0.1', 'https://overpass-api.de/api/interpreter',
                      '--data-urlencode', 'data=' + query], capture_output=True, text=True, check=True).stdout
KX = 111320 * math.cos(math.radians(LAT0))
ways = []
for e in json.loads(out)['elements']:
    tags = e.get('tags', {})
    ways.append({'id': e['id'], 'name': tags.get('name'), 'en': tags.get('name:en'), 'main': e['id'] == WAY,
                 'points': [[round((p['lon'] - LON0) * KX, 1), round(-(p['lat'] - LAT0) * 110950, 1)] for p in e['geometry']]})
ways.sort(key=lambda w: w['id'])
path = pathlib.Path(__file__).parent.parent / 'src' / 'streets.json'
path.write_text(json.dumps({'licence': 'ODbL 1.0, (c) OpenStreetMap contributors', 'ways': ways}, ensure_ascii=False, separators=(',', ':')))
print(len(ways), 'streets,', sum(1 for w in ways if w['name']), 'named,', path.stat().st_size // 1000, 'KB')
