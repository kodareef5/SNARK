// The map data stages' own rules (tools/mapdata), in their venv: what a place gets does not hang on the cut round it.

import { expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { python, test } from "../fixtures/needs-python.ts";

test("the groves' field at a place is the same whatever cut is made round it", () => {
  expect(python(`
import numpy as np
from fine import grove_field, threshold
a = grove_field(7, -1000.0, 2000.0, 600, 400)
b = grove_field(7, -877.0, 1923.0, 200, 100)
f = grove_field(7, 5000.0, 9000.0, 1000, 1000)
print(np.array_equal(a[77:177, 123:323], b), abs(float((f > threshold(7, 0.7)).mean()) - 0.3) < 0.03)
`).trim()).toBe("True True");
});

test("a split piece's id comes from what it is a piece of, and two alike take the next free", () => {
  expect(python(`
from split import Ids, SPLIT_BASE, SPLIT_SPAN
a, b = Ids(), Ids()
first = a.take('piece 12 345')
b.take('osm 99'); b.take('rest 1 2 3')
print(first == b.take('piece 12 345'), SPLIT_BASE <= first < SPLIT_BASE + SPLIT_SPAN)
c = Ids(); c.taken.add(first)
print(c.take('piece 12 345') == first + 1)
`).trim()).toBe("True True\nTrue");
});

test("a download is kept for the request it answered, and asked again for another", () => {
  const root = mkdtempSync(join(tmpdir(), "snark-fetch-"));
  try {
    expect(python(`
import json, pathlib, fetch
root = pathlib.Path(${JSON.stringify(root)})
(root / 'raw').mkdir()
class M: raw = root / 'raw'; root = root
asked = []
class R:
    def __init__(self, b): self.content = b
def get(url, params=None, data=None, accept=None):
    asked.append(params or data); return R(json.dumps(params or data).encode())
fetch.get = get
man = fetch.Manifest(M)
fetch.keep(M, man, 'a.tif', 'https://x/y', 's', 'l', params={'coverage': 'one'})
fetch.keep(M, man, 'a.tif', 'https://x/y', 's', 'l', params={'coverage': 'one'})
fetch.keep(M, man, 'a.tif', 'https://x/y', 's', 'l', params={'coverage': 'two'})
fetch.keep(M, man, 'q.json', 'https://one/api', 's', 'l', data={'data': 'Q'})
fetch.keep(M, man, 'q.json', 'https://two/api', 's', 'l', data={'data': 'Q'})
print(len(asked), json.loads((root / 'raw/a.tif').read_text())['coverage'], sorted(json.loads((root / 'downloads.json').read_text())))
`).trim()).toBe("3 two ['a.tif', 'q.json']");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a failed record leaves the download missing until its digest is saved", () => {
  const root = mkdtempSync(join(tmpdir(), "snark-fetch-retry-"));
  try {
    expect(python(`
import pathlib, fetch
root = pathlib.Path(${JSON.stringify(root)})
(root / 'raw').mkdir()
class M: raw = root / 'raw'; root = root
class R: content = b'new'
fetch.get = lambda *a, **k: R()
man = fetch.Manifest(M)
man.record('a.tif', 'https://x/y', 's', 'l', b'old')
def fail(*args): raise OSError('out of space')
man.record = fail
try:
    fetch.keep(M, man, 'a.tif', 'https://x/y', 's', 'l')
except OSError:
    pass
print((M.raw / 'a.tif').exists())
man = fetch.Manifest(M)
fetch.keep(M, man, 'a.tif', 'https://x/y', 's', 'l')
print(man.records['a.tif']['sha256'] == __import__('hashlib').sha256(b'new').hexdigest())
`).trim()).toBe("False\nTrue");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a regional extract is recorded before its answers are marked complete", () => {
  const root = mkdtempSync(join(tmpdir(), "snark-extract-"));
  try {
    expect(python(`
import hashlib, json, pathlib, fetch, osm_local
root = pathlib.Path(${JSON.stringify(root)})
(root / 'raw').mkdir()
pbf = root / 'region-latest.osm.pbf'
pbf.write_bytes(b'x' * 5_000_001)
osm_local.region_file = lambda cache, region: pbf
osm_local.cut = lambda src, bounds, out: None
osm_local.answer = lambda area, names: {n: {'elements': []} for n in names}
class M:
    raw = root / 'raw'; root = root
    city = {'osm': {'extract': 'north-america/us/region', 'source': 's', 'licence': 'l'}}
    def lonlat_bounds(self, margin=0): return (0, 0, 1, 1)
man = fetch.Manifest(M)
def fail(): raise OSError('out of space')
man.save = fail
try:
    fetch.osm_extract(M(), man, ['osm', 'ways'])
except OSError:
    pass
man = fetch.Manifest(M)
fetch.osm_extract(M(), man, ['osm', 'ways'])
r = json.loads((root / 'downloads.json').read_text())['osm/extract']
print(r['bytes'], r['sha256'] == hashlib.sha256(pbf.read_bytes()).hexdigest())
`).trim().split("\n").at(-1)).toBe("5000001 True");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an OpenStreetMap outline wholly past the cut's edge is not a building of it", () => {
  expect(python(`
from shapely.geometry import box
from split import on_cut
cut = box(0, 0, 100, 100)
past, across, within = on_cut(box(120, 10, 150, 40), cut), on_cut(box(90, 10, 130, 40), cut), on_cut(box(10, 10, 40, 40), cut)
print(past, across.bounds, within.area)
`).trim()).toBe("None (90.0, 10.0, 100.0, 40.0) 900.0");
});

test("an OpenStreetMap outline across the cut's edge is no new building where a footprint covers its part on the cut", () => {
  expect(python(`
from shapely.geometry import box
from shapely.strtree import STRtree
from split import lacking
clip = box(0, 0, 1000, 1000)
# A mall mostly south of the edge; the survey's footprint of it, cut to the edge, covers its part on the cut.
usa = [(box(100, 0, 220, 44), {'id': 1})]
tree = STRtree([g for g, _ in usa])
mall, shed, far = box(104, -400, 216, 37), box(300, -50, 340, 30), box(500, -90, 540, -10)
print([None if q is None else round(q.area) for q in (lacking(p, clip, usa, tree) for p in (mall, shed, far, box(600, 600, 620, 620)))])
`).trim()).toBe("[None, 1200, None, 400]");
});

test("a road the frame cuts twice says where each of its runs starts along it", () => {
  expect(python(`
from shapely.geometry import LineString, box
from streets import run_starts
whole = LineString([(0, 0), (100, 0), (100, 50), (0, 50)])
frame = box(-10, -10, 60, 60)
print(run_starts(whole, whole.intersection(frame)), run_starts(whole, whole.intersection(box(-10, -10, 200, 200))), run_starts(whole, whole.intersection(box(20, -10, 200, 20))))
`).trim()).toBe("[0.0, 190.0] [0.0] [20.0]");
});

test("a water relation whose ring is drawn in several ways keeps its lake and its island", () => {
  expect(python(`
from common import relation_polygon
way = lambda pts: {'type': 'way', 'geometry': [{'lon': x, 'lat': y} for x, y in pts]}
outer = [way([(0, 0), (10, 0)]), way([(10, 0), (10, 10)]), way([(10, 10), (0, 10)]), way([(0, 10), (0, 0)])]
inner = [way([(4, 4), (6, 4), (6, 6)]), way([(6, 6), (4, 6), (4, 4)])]
g = relation_polygon([{**w, 'role': 'outer'} for w in outer] + [{**w, 'role': 'inner'} for w in inner], lambda x, y: (x, y))
print(round(g.area, 3), len(g.interiors))
`).trim()).toBe("96.0 1");
});

test("a footprint split adds stands in the 2 m layer as in the 1 m, not only at its edge", () => {
  expect(python(`
import numpy as np
from affine import Affine
from shapely.geometry import box
from common import Map
from fine import coarse_buildings
class M: pass
m = M(); m.shape = (50, 50); m.grid = Affine(2, 0, 0, 0, -2, 100)
m.burn = lambda items, shape, tx=None: Map.burn(m, items, shape, tx)
fine = m.burn([(box(40, 40, 60, 60), 1)], (100, 100), Affine(1, 0, 0, 0, -1, 100))
a = coarse_buildings(m, [(box(40, 40, 60, 60), {})], fine)
print(int(a[25, 25]), int(fine[50, 50]), int(a.sum()) > 90, int(a[0].sum()))
`).trim()).toBe("1 1 True 0");
});

test("an elevation index that does not answer leaves the cut its tiles of before", () => {
  const root = mkdtempSync(join(tmpdir(), "snark-dem-"));
  try {
    expect(python(`
import json, pathlib, fetch
root = pathlib.Path(${JSON.stringify(root)})
(root / 'dem_selection.json').write_text(json.dumps([
  {'name': 'a.tif', 'url': 'u/a.tif', 'project': 'P1', 'z_to_m': 1, 'fill': False},
  {'name': 'b.tif', 'url': 'u/b.tif', 'project': 'P2', 'z_to_m': 1, 'fill': True}]))
class M:
    pass
m = M(); m.root = root; m.lonlat_bounds = lambda margin: (0, 0, 1, 1)
class Down:
    def json(self): return {'error': 'Expecting value', 'showToast': True}
fetch.get = lambda *a, **k: Down()
d = {'kind': 'tnm', 'dataset': 'D', 'project': 'P1'}
print([t['name'] for t in fetch.dem_tiles(m, None, d)])
def timeout(*args, **kwargs): raise RuntimeError('request retries exhausted')
fetch.get = timeout
print([t['name'] for t in fetch.dem_tiles(m, None, d)])
try:
    fetch.dem_tiles(m, None, {**d, 'project': 'P3'})
except SystemExit as e:
    print('stopped', 'P3' in str(e))
`).trim().split("\n").slice(-2)).toEqual(["['a.tif']", "stopped True"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a service way on a car park's deck or an upper floor is no street; a bridge and a main road are", () => {
  expect(python(`
from streets import levels, off_ground, parking_buildings
square = lambda w: [{'lon': x, 'lat': y} for x, y in [(w, 0), (w + 40, 0), (w + 40, 30), (w, 30), (w, 0)]]
garages = parking_buildings([{'type': 'way', 'tags': {'building': 'yes', 'parking': 'multi-storey'}, 'geometry': square(0)}, {'type': 'way', 'tags': {'building': 'retail'}, 'geometry': square(100)}], lambda lon, lat: (lon, lat))
aisle = {'highway': 'service', 'service': 'parking_aisle'}
ways = [(aisle, [(5, 5), (35, 5)]), (aisle, [(-50, 5), (10, 5)]), (aisle, [(105, 5), (135, 5)]),
        ({'highway': 'service', 'level': '2'}, []), ({'highway': 'service', 'level': '0;1'}, []), ({'highway': 'service', 'layer': '-1'}, []),
        ({'highway': 'service', 'layer': '1', 'bridge': 'yes'}, []), ({'highway': 'service', 'layer': '-1', 'tunnel': 'building_passage'}, []),
        ({'highway': 'primary', 'layer': '1'}, []), ({'highway': 'residential'}, [])]
print([off_ground(t, pts, garages) for t, pts in ways], levels('0-2'), levels('-1;1'), levels('-2-1'), levels('roof'))
`).trim()).toBe("['parking', None, None, 'level', None, 'layer', None, None, None, None] [0.0, 2.0] [-1.0, 1.0] [-2.0, 1.0, 0.0] []");
});

test("a road piece says whether its way runs through a building; it stays a street, no tunnel", () => {
  const root = mkdtempSync(join(tmpdir(), "snark-passage-"));
  try {
    expect(python(`
import pathlib, streets
class M:
    pass
m = M(); m.crs = 'EPSG:3857'; m.b = (-1000, -1000, 1000, 1000); m.raw = pathlib.Path(${JSON.stringify(root)}); m.base = m.raw
way = lambda k, tags: {'type': 'way', 'id': k, 'tags': {'highway': 'service', **tags}, 'geometry': [{'lon': 0.001, 'lat': k * 0.001}, {'lon': 0.003, 'lat': k * 0.001}]}
out, stats = streets.roads(m, [way(1, {'tunnel': 'building_passage'}), way(2, {'covered': 'yes'}), way(3, {'indoor': 'yes'}), way(4, {}), way(5, {'tunnel': 'yes'}), way(6, {'covered': 'no'})], [])
print([(p['id'], p['passage'], p['tunnel']) for g, p in out])
`).trim().split("\n").at(-1)).toBe("[('osm:1:0', True, False), ('osm:2:0', True, False), ('osm:3:0', True, False), ('osm:4:0', False, False), ('osm:5:0', False, True), ('osm:6:0', False, False)]");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a height reads its own unit, and a bare one the city's", () => {
  expect(python(`
from units import metres, storeys
print([metres(v) for v in ['120 feet', '120 ft', "120'", '36 m', '36.5', '12\\'6"', '15.14;14.27', '1,200 ft', '36,5', 'yes', None]], metres('36.5', 'feet'))
print([storeys(v) for v in ['12', '3.5', '12;13', '#F-1', '0']])
`).trim()).toBe("[36.6, 36.6, 36.6, 36.0, 36.5, 3.8, 15.1, 365.8, 36.5, None, None] 11.1\n[12.0, 3.5, 12.0, None, None]");
});

test("a feet city reads its houses as feet and the towers it maps by hand as metres", () => {
  expect(python(`
from labels import bare_reading
print(bare_reading('10.5', 'feet', 3.3), bare_reading('178.9', 'feet', 81.4), bare_reading('9.2', 'feet', 9.0), bare_reading('13.88', 'feet', None))
print(bare_reading('178.9', 'metres', 81.4), bare_reading('60 ft', 'metres', None), bare_reading('yes', 'feet', 5))
`).trim()).toBe("(3.2, 'unit') (178.9, 'survey') (9.2, 'survey') (4.2, 'unit')\n(178.9, 'unit') (18.3, 'tagged') None");
});

test("storeys win where height and storeys disagree and the survey sides with them", () => {
  expect(python(`
from labels import own_height
print(own_height({'height': '18.26', 'building:levels': '4'}, 9.4, False, 'feet'))
print(own_height({'building:levels': '4'}, 3.8, False, 'metres'))
print(own_height({'building:levels': '24'}, 26.0, True, 'metres'), own_height({}, 26.0, True, 'metres'), own_height({}, 90.0, True, 'metres', False))
`).trim()).toBe("(14.0, 'levels', 4.0, True)\n(3.8, 'usa_structures', 4.0, True)\n(84.0, 'levels', 24.0, False) (26.0, 'usa_structures', None, False) (None, None, None, False)");
});

test("a canopy's ground is cut out of its footprint, a tower in its podium is cut first", () => {
  expect(python(`
from shapely.geometry import box
from split import cut
rule = {'split_cover': 0.6}
tags = {1: {'building': 'retail', 'height': '4'}, 2: {'building': 'roof'}, 3: {'building': 'yes', 'height': '20'}, 4: {'building': 'yes', 'height': '120'}, 5: {'building': 'yes', 'building:min_level': '2'}}
g, pieces, whole = cut(box(0, 0, 40, 20), [(1, box(0, 0, 20, 20)), (2, box(20, 0, 40, 20)), (5, box(0, 10, 40, 14))], tags, rule)
print(round(g.area), g.bounds, pieces, whole, cut(box(0, 0, 20, 10), [(2, box(0, 0, 20, 10))], tags, rule))
podium = [(3, box(0, 0, 60, 60)), (4, box(20, 20, 40, 40))]
print([(w, round(p.area), h) for w, p, h in cut(box(0, 0, 60, 60), podium, tags, rule)[1]], cut(box(0, 0, 60, 60), podium, tags, {**rule, 'split_taller_first': False})[1:])
`).trim()).toBe("400 (0.0, 0.0, 20.0, 20.0) [] 1 (None, [], None)\n[(3, 3200, None), (4, 400, 3)] ([], 3)");
});

test("labels join outlines by overlap; a piece takes its parent's survey unless a tower's", () => {
  const root = mkdtempSync(join(tmpdir(), "snark-labels-"));
  try {
    expect(python(`
import json, pathlib, subprocess, sys
from pyproj import Transformer
root = pathlib.Path(${JSON.stringify(root)})
crs = '+proj=tmerc +lat_0=0 +lon_0=0 +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs'
back = Transformer.from_crs(crs, 4326, always_xy=True)
for d in ('base', 'blocks', 'raw/osm'): (root / d).mkdir(parents=True)
(root / 'map.json').write_text(json.dumps({'crs_wkt': crs, 'crs_proj': crs, 'bounds': [-1000, -1000, 1000, 1000], 'grid_samples': [1001, 1001], 'spacing_m': 2, 'frame': [2048, 2048]}))
box = lambda x0, y0, x1, y1: [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]
ell = [[100, 0], [160, 0], [160, 20], [120, 20], [120, 60], [100, 60], [100, 0]]
feet = {1: [box(0, 0, 60, 60)], 2: [ell], 3: [box(125, 25, 160, 60)], 6: [box(300, 0, 400, 100), box(410, 0, 414, 4)], 7: [box(416, 0, 440, 4)], 8: [box(500, 0, 520, 20), box(530, 0, 550, 20)],
        501: [box(600, 0, 620, 20)], 502: [box(620, 0, 660, 20)], 511: [box(700, 0, 720, 20)], 512: [box(720, 0, 800, 40)], 513: [box(760, 10, 780, 30)],
        9: [box(900, 0, 960, 40)], 10: [box(-200, 0, -180, 20)], 11: [box(-300, 0, -260, 40)], 12: [box(-400, 0, -340, 40)], 13: [box(-500, 0, -460, 40)], 14: [box(-600, 0, -560, 40)]}
# Pieces of split footprints, their survey their parent's: a tower the survey measured beside a podium, and a tower the
# survey missed on its podium, with another standing in it.
pieces = {501: (50, 91), 502: (50, 92), 511: (51, 93), 512: (51, 94), 513: (51, 95)}
props = lambda k: {'id': k, **({'parent': pieces[k][0], 'osm_way': pieces[k][1]} if k in pieces else {}), **({'host': 94} if k == 513 else {})}
geo = lambda rings: {'type': 'Polygon', 'coordinates': [rings[0]]} if len(rings) == 1 else {'type': 'MultiPolygon', 'coordinates': [[r] for r in rings]}
(root / 'base/buildings.geojson').write_text(json.dumps({'type': 'FeatureCollection', 'features': [{'type': 'Feature', 'geometry': geo(r), 'properties': props(k)} for k, r in feet.items()]}))
survey = {501: 100, 502: 100, 511: 26, 512: 26, 513: 26, 12: 8, 13: 30}
(root / 'base/buildings_attributes.json').write_text(json.dumps({'fields': ['OBJECTID', 'HEIGHT', 'OCC_CLS', 'PRIM_OCC'], 'rows': [[k, survey.get(k, 20), None, None] for k in feet]}))
lonlat = lambda ring: [dict(zip(('lon', 'lat'), back.transform(x, y))) for x, y in ring]
ways = {11: (box(0, 0, 60, 60), {'height': '20'}), 12: (box(10, 10, 30, 30), {'height': '120'}), 21: (ell, {'height': '30'}), 31: (box(125, 25, 160, 60), {'height': '8'}),
        81: (box(500, 0, 520, 20), {'height': '10'}), 82: (box(530, 0, 550, 20), {'height': '40'}),
        91: (box(600, 0, 620, 20), {'height': '110'}), 92: (box(620, 0, 660, 20), {}), 93: (box(700, 0, 720, 20), {'height': '350'}), 94: (box(720, 0, 800, 40), {}), 95: (box(760, 10, 780, 30), {'height': '120'}),
        111: (box(-262, 0, -200, 40), {'height': '90', 'name': 'Sliver Hall'})}
outlines = [{'type': 'way', 'id': w, 'tags': {'building': 'yes', **t}, 'geometry': lonlat(r)} for w, (r, t) in ways.items()]
(root / 'raw/osm/buildings.json').write_text(json.dumps({'elements': outlines}))
centre = lambda g: {'lat': (min(p['lat'] for p in g) + max(p['lat'] for p in g)) / 2, 'lon': (min(p['lon'] for p in g) + max(p['lon'] for p in g)) / 2}
(root / 'raw/osm/all.json').write_text(json.dumps({'elements': [{'type': 'way', 'id': o['id'], 'tags': o['tags'], 'center': centre(o['geometry'])} for o in outlines]}))
# A podium drawn as a part, a tower standing on it from 20 m, and a canopy part, which is no volume.
# A raised part over a lower building (a skybridge over its court) is left out; two parts under a reviewed storeys count.
parts = [(box(900, 0, 960, 40), {'height': '20'}), (box(910, 10, 930, 30), {'min_height': '20', 'height': '80'}), (box(940, 0, 960, 10), {'building:part': 'roof', 'height': '6'}),
         (box(-390, 10, -370, 30), {'min_height': '20', 'height': '30'}), (box(-500, 0, -480, 40), {'height': '10'}), (box(-480, 0, -460, 40), {'height': '30'}),
         (box(-600, 0, -560, 40), {'height': '15'}), (box(-590, 10, -570, 30), {'building:levels': '37'})]
(root / 'raw/osm/features.json').write_text(json.dumps({'elements': [{'type': 'way', 'id': 900 + k, 'tags': {'building:part': 'yes', **t}, 'geometry': lonlat(r)} for k, (r, t) in enumerate(parts)]}))
where = lambda x, y: list(back.transform(x, y))
(root / 'blocks/heights.authored.json').write_text(json.dumps([{'name': 'Kiosk', 'at': where(412, 2), 'set': {'height_m': 9, 'height_from': 'reviewed_source'}},
                                                               {'name': 'Hall', 'at': where(-190, 10), 'set': {'levels': 12}}, {'name': 'Shed', 'at': where(-490, 20), 'set': {'levels': 2}},
                                                               {'name': 'Annex', 'at': where(-580, 20), 'part': True, 'set': {'levels': 7}}]))
def labels(unit):
    (root / 'city.json').write_text(json.dumps({'height_units': unit, 'footprints': {}}))
    run = subprocess.run([sys.executable, '-I', 'tools/mapdata/labels.py', str(root)], capture_output=True, text=True)
    assert run.returncode == 0, run.stderr
    return json.loads((root / 'blocks/labels.json').read_text())
# A feet city reads a polygon's bare height by the survey's word too.
print(labels('feet')['8']['polygons'])
L = labels('metres')
print(L['1']['height_m'], L['1']['rest_m'], [p['height_m'] for p in L['1']['parts']], L['1']['kind'])
print(L['2']['height_m'], L['3']['height_m'], L['6']['height_m'], L['7']['height_m'], L['8']['polygons'])
print(L['502']['height_m'], L['512']['height_m'], L['501'].get('outline'), L['513'].get('host'), L['513']['height_m'])
print(L['9']['height_m'], L['9']['rest_m'], sorted(p['height_m'] for p in L['9']['parts']), L['10']['height_m'], L['10']['height_from'])
print([L['11'][k] for k in ('name', 'height_m')], 'parts' in L['11'], L['12']['height_m'], 'parts' in L['12'], [L['13'][k] for k in ('height_m', 'height_from')], 'parts' in L['13'])
# A reviewed part takes its storeys, and its building stands to its tallest part.
print(L['14']['height_m'], sorted(p['height_m'] for p in L['14']['parts']))
`).trim()).toBe("[{'height_m': 10.0, 'rest_m': 10.0}, {'height_m': 40.0, 'rest_m': 40.0}]\n120.0 20.0 [120.0] tower\n30.0 8.0 9 20.0 [{'height_m': 10.0, 'rest_m': 10.0}, {'height_m': 40.0, 'rest_m': 40.0}]\nNone 26.0 True 512 120.0\n80.0 20.0 [20.0, 80.0] 42.0 reviewed_levels\n[None, 20.0] False 8.0 False [7.0, 'reviewed_levels'] False\n24.5 [15.0, 24.5]");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
