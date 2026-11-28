"""Split USA Structures footprints that hold a row of attached buildings into those buildings, as OpenStreetMap draws
them. USA Structures traces outlines from imagery, so houses sharing walls come out as one footprint a block face long;
on a slope that one footprint is levelled as one floor. Where two or more OpenStreetMap buildings stand inside a
footprint and together cover most of it, each becomes a footprint of its own, cut to the parent's outline, with the
parent's attributes and a PARENT field naming it; where they overlap the taller is cut first. A roof on posts or a
building raised over the ground (a canopy, a skybridge) is no footprint: where it stands over no building, its ground is
cut out of the footprint. OpenStreetMap buildings that USA Structures lacks are added. A building's parts (building:part)
stay in their building's footprint: the labels stage gives them their heights. Run after the attributes step, when
city.json's footprints say "split_by_osm": true. Fetch first (fetch.py osm): raw/osm/buildings.json is the answer to
blocks/buildings.overpassql.
python tools/mapdata/split.py <map folder>"""
import json
import sys
from pathlib import Path
from pyproj import Transformer
from shapely import make_valid
from shapely.geometry import MultiPolygon, Polygon, box
from shapely.ops import unary_union
from shapely.strtree import STRtree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import folder_arg, relation_polygon  # noqa: E402
from prepare import buildings  # noqa: E402
from units import metres, raised, tagged_height  # noqa: E402

# Ids of split pieces start here: above any USA Structures object id, and four times it still fits an int32.
SPLIT_BASE = 500_000_000
# Ids a piece's key may hash to past SPLIT_BASE: 2^30 of them, so a city's pieces rarely meet.
SPLIT_SPAN = 1 << 30


class Ids:
    """A piece's id from what it is a piece of, not from its place in the order: an earlier split moves no other id.
    The few keys that hash alike take the next free id in the order they come."""

    def __init__(self):
        self.taken = set()

    def take(self, key):
        import hashlib
        i = SPLIT_BASE + int.from_bytes(hashlib.sha256(key.encode()).digest()[:8], 'little') % SPLIT_SPAN
        while i in self.taken:
            i = SPLIT_BASE + (i - SPLIT_BASE + 1) % SPLIT_SPAN
        self.taken.add(i)
        return i
SLIVER_M2 = 8


def largest(g):
    return max(g.geoms, key=lambda h: h.area) if hasattr(g, 'geoms') else g


def on_cut(p, clip):
    """An OpenStreetMap outline as the cut holds it, as prepare.py cuts USA Structures' footprints, or None where none
    of it is on the cut: the extract's margin brings whole outlines past the edge, kept for matching but not built."""
    if not p.intersects(clip):
        return None
    q = largest(make_valid(p.intersection(clip)))
    return q if q.geom_type == 'Polygon' and q.area >= SLIVER_M2 else None



def lacking(p, clip, usa, usa_tree):
    """An OpenStreetMap outline USA Structures lacks, as the cut holds it, or None: its part on the cut, which the
    footprints overlap by less than a fifth. The footprints are cut to the edge, so the whole of an outline that crosses
    it is never a fifth covered: against the whole, 47 buildings round Las Vegas's edge were built twice, one in the other."""
    q = on_cut(p, clip)
    if q is None or sum(usa[i][0].intersection(q).area for i in usa_tree.query(q)) >= .2 * q.area:
        return None
    return q


def standing(t, unit='metres'):
    """Whether an OpenStreetMap building stands on the ground as one of its own: no roof on posts (a canopy, a carport)
    and none raised over the ground (a skybridge)."""
    return t.get('building') != 'roof' and not raised(t, unit)


def cut(g, inside, tags, rule, unit='metres'):
    """A survey footprint `g` and the OpenStreetMap buildings whose middles it holds, [(way, polygon)]: what is left of
    it once the ground under a roof or a raised building over no building is cut out (None where none is), the pieces
    it is cut into, [(way or None, polygon, host way or None)], none where it stays whole, and the way of the one
    building that covers most of it where it stays whole, else None. Where buildings overlap the taller is cut first, so
    a tower standing through the casino drawn round it is not swallowed; with split_taller_first false, the larger."""
    over = [(w, p) for w, p in inside if not standing(tags[w], unit)]
    inside = [(w, p) for w, p in inside if standing(tags[w], unit)]
    if over:
        bare = unary_union([p for _, p in over])
        if inside:
            bare = bare.difference(unary_union([p for _, p in inside]))
        rest = make_valid(g.difference(bare))
        left = [h for h in getattr(rest, 'geoms', [rest]) if h.geom_type == 'Polygon' and h.area >= SLIVER_M2]
        if not left:
            return None, [], None
        g = left[0] if len(left) == 1 else MultiPolygon(left)
    if rule.get('split_taller_first', True):
        inside = sorted(inside, key=lambda wp: (-(tagged_height(tags[wp[0]], unit) or 0), -wp[1].area, wp[0]))
    else:
        inside = sorted(inside, key=lambda wp: (-wp[1].area, wp[0]))
    cover_min = rule.get('split_cover', 0.6)
    pieces, taken = [], None
    for way, p in inside:
        piece = p.intersection(g)
        if taken is not None:
            piece = piece.difference(taken)
        piece = largest(make_valid(piece)) if not piece.is_empty else piece
        if piece.is_empty or piece.geom_type != 'Polygon' or piece.area < SLIVER_M2:
            continue
        pieces.append((way, piece))
        taken = piece if taken is None else taken.union(piece)
    covered = sum(p.area for _, p in pieces)
    rest = []
    if pieces and covered < cover_min * g.area and g.area >= rule.get('split_remainder_m2', float('inf')):
        # A large footprint OpenStreetMap only partly draws (a mall round a theatre and a hotel tower) would take its
        # tallest building's height everywhere: its mapped buildings stand apart and what is left keeps the survey's.
        left = g.difference(unary_union([p for _, p in pieces])).buffer(-1.5).buffer(1.5, join_style=2)
        rest = [h for h in getattr(left, 'geoms', [left]) if h.geom_type == 'Polygon' and h.area >= 60]
    if not rest and (len(pieces) < 2 or covered < cover_min * g.area):
        return g, [], pieces[0][0] if len(pieces) == 1 and covered >= cover_min * g.area else None
    # A building standing within a larger one (a hotel tower in its resort) names that host: a tower OpenStreetMap leaves
    # unnamed is labelled by the resort it belongs to, and stands on its floor.
    shapes, hosts = dict(inside), {}
    for way, _ in pieces:
        p = shapes[way]
        best = max(((q.intersection(p).area, w) for w, q in inside if w != way and q.area > p.area), default=(0, None))
        if best[0] > .25 * p.area:
            hosts[way] = best[1]
    return g, [(way, piece, hosts.get(way)) for way, piece in sorted(pieces, key=lambda wp: wp[0])] + [(None, h, None) for h in sorted(rest, key=lambda h: (h.centroid.x, h.centroid.y))], None


def main():
    m = folder_arg()
    rule = m.city['footprints']
    if not rule.get('split_by_osm'):
        print('split: off for this city')
        return
    unit = m.city.get('height_units') or 'metres'
    usa = buildings(m)
    tm = Transformer.from_crs(4326, m.crs, always_xy=True)
    osm, tags = [], {}
    for el in json.loads((m.raw / 'osm/buildings.json').read_text())['elements']:
        g = el.get('geometry') or []
        if el['type'] == 'relation' and el.get('members'):
            # A multipolygon building (Elara, Palms Place), as the way its outer rings draw; a relation's id is kept
            # negative, so it never meets a way of the same number.
            area = relation_polygon(el['members'], tm.transform)
            if area is None:
                continue
            p, key = largest(make_valid(area)), -el['id']
        elif el['type'] != 'way' or len(g) < 4 or g[0] != g[-1]:
            continue
        else:
            p, key = largest(make_valid(Polygon([tm.transform(q['lon'], q['lat']) for q in g]))), el['id']
        if p.geom_type == 'Polygon' and p.area >= SLIVER_M2:
            osm.append((key, p))
            tags[key] = el.get('tags', {})
    tree = STRtree([p for _, p in osm])
    out, split, pieces_total, rows, remainders, cleared, gone, linked = [], 0, 0, [], 0, 0, 0, 0
    ids = Ids()
    used = set()
    for g, props in sorted(usa, key=lambda gp: gp[1]['id']):
        inside = sorted((osm[i] for i in tree.query(g) if g.contains(osm[i][1].representative_point())), key=lambda wp: wp[0])
        used.update(way for way, _ in inside)
        kept, pieces, whole = cut(g, inside, tags, rule, unit)
        if kept is None:
            gone += 1
            continue
        cleared += kept is not g
        if not pieces:
            # A footprint one building covers most of is that building's: a place named by its way finds it.
            out.append((kept, {**props, 'osm_way': whole} if whole is not None else props))
            linked += whole is not None
            continue
        split += 1
        for way, piece, host in pieces:
            key = f"piece {props['id']} {way}" if way is not None else f"rest {props['id']} {round(piece.centroid.x)} {round(piece.centroid.y)}"
            pid = ids.take(key)
            out.append((piece, {'id': pid, 'parent': props['id'], 'osm_way': way, **({'host': host} if host is not None else {})}))
            rows.append((pid, props['id'], round(piece.area, 1)))
            pieces_total += 1
            remainders += way is None
    # Buildings USA Structures lacks, most of them newer than its imagery (San Francisco's tallest among them): an
    # OpenStreetMap outline of 40 m2 or more, on land, that USA Structures' footprints overlap by less than a fifth.
    usa_tree = STRtree([g for g, _ in usa])
    clip = box(*m.b)
    water = m.vectors('areawater')
    wet = STRtree([g for g, _ in water])
    added = 0
    for way, p in sorted(osm, key=lambda wp: wp[0]):
        t = tags[way]
        if way in used or p.area < 40 or not standing(t, unit) or t.get('building') in ('houseboat', 'construction') or (metres(t.get('height'), unit) or 3) < 2:
            continue
        q = p.representative_point()
        if any(water[i][0].contains(q) for i in wet.query(q)):
            continue
        p = lacking(p, clip, usa, usa_tree)
        if p is None:
            continue
        pid = ids.take(f'osm {way}')
        out.append((p, {'id': pid, 'parent': None, 'osm_way': way}))
        rows.append((pid, None, round(p.area, 1)))
        added += 1
    path = m.base / 'buildings_attributes.json'
    attrs = json.loads(path.read_text())
    m.write_features('buildings', out)

    fields = attrs['fields'] if 'PARENT' in attrs['fields'] else attrs['fields'] + ['PARENT']
    oid, sq = fields.index('OBJECTID'), fields.index('SQMETERS')
    own = [r + [None] * (len(fields) - len(r)) for r in attrs['rows'] if r[oid] < SPLIT_BASE]
    by_id = {r[oid]: r for r in own}
    derived = []
    source = fields.index('SOURCE') if 'SOURCE' in fields else None
    # A merged footprint's occupancy is the block's. Ordinary fabric (homes, shops, works) describes the whole row, but an
    # institution names one tenant (one school makes a row of houses "Education"), so a piece of such a block takes its
    # kind from OpenStreetMap or its neighbours instead.
    blocked = [fields.index(f) for f in ('OCC_CLS', 'PRIM_OCC', 'SEC_OCC') if f in fields]
    occ = fields.index('OCC_CLS') if 'OCC_CLS' in fields else None
    for piece_id, parent, area in rows:
        r = list(by_id.get(parent) or [None] * len(fields))
        r[oid], r[sq], r[-1] = piece_id, area, parent
        if occ is not None and r[occ] not in ('Residential', 'Commercial', 'Industrial'):
            for k in blocked:
                r[k] = None
        if parent is None and source is not None:
            r[source] = 'OpenStreetMap'
        derived.append(r)
    attrs['fields'], attrs['rows'] = fields, own + derived
    path.write_text(json.dumps(attrs) + '\n')
    print(f'split: {split} of {len(usa)} USA Structures footprints into {pieces_total - remainders} OpenStreetMap buildings and {remainders} remainders; '
          f'{cleared} cut back from the ground under a roof or a raised building and {gone} gone under one; {linked} kept whole as the one building covering most of them; '
          f'{added} OpenStreetMap buildings added; {len(out)} footprints')


if __name__ == '__main__':
    main()
