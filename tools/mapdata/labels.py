"""Label a map's building footprints with what OpenStreetMap and USA Structures know of them: a name, a kind, a
height, storeys, an address, the uses inside, and the parts of a building that stand at heights of their own. Writes
blocks/labels.json (by footprint id), blocks/places.json (parks, bridges, piers, monuments and other named places that
are not buildings) and blocks/height-units.json (how its bare heights were read).
Fetch first (fetch.py osm): raw/osm/all.json is the Overpass answer to blocks/osm.overpassql, raw/osm/buildings.json
the buildings' outlines (a city that does not split has the same answer made from its cut, raw/osm/area.osm.pbf), and
raw/osm/features.json the buildings' parts.
python tools/mapdata/labels.py <map folder>"""
import collections
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
import shapely
from pyproj import Transformer
from shapely import make_valid
from shapely.geometry import Point, Polygon, shape
from shapely.strtree import STRtree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import Map, relation_polygon  # noqa: E402
from units import LEVEL_M, is_bare, metres, raised, reading, storeys  # noqa: E402

# In a city whose bare heights are feet, a bare height stays metres where the survey measured the building this tall or
# taller and the number is under FEET_RATIO[0] times the survey's (towers mapped by hand), or where it is near the
# survey's own (NEAR_SURVEY): Tampa's house import is in feet, its downtown towers in metres.
TALL_SURVEY_M = 10
FEET_RATIO = (2.6, 4.2)
NEAR_SURVEY = (0.7, 1.4)
# An outline is a footprint's own where it covers this share of the footprint; one covering less stands in it as a part.
OWN_SHARE = 0.2
# Another outline or a part is a footprint's where this share of it stands in the footprint, and no less.
HOME_SHARE = 0.25
# A part stands apart from the rest of its footprint where their heights differ by this much, and no smaller than this.
PART_STEP_M = 2.0
PART_LEAST_M2 = 32
SLIVER_M2 = 8
# A piece's survey height is its parent's: it does not take it where it matches, within this share, a sibling's own
# height that is a tower's, since the survey then measured that tower.
TOWER_M = 32
MATCH = 0.25

AMENITY = {"fire_station": "fire_station", "police": "police_station", "hospital": "hospital", "clinic": "hospital", "school": "school", "kindergarten": "school",
           "university": "university", "college": "university", "library": "library", "townhall": "city_hall", "courthouse": "courthouse", "post_office": "post_office",
           "place_of_worship": "place_of_worship", "theatre": "theatre", "cinema": "theatre", "arts_centre": "theatre", "bank": "bank", "nightclub": "nightlife",
           "marketplace": "market", "prison": "prison", "ferry_terminal": "port", "community_centre": "government", "conference_centre": "convention_center",
           "events_venue": "convention_center", "casino": "nightlife", "bus_station": "transit_station", "fuel": "other"}
BUILDING = {"hotel": "hotel", "apartments": "apartment_block", "residential": "apartment_block", "house": "house", "detached": "house", "semidetached_house": "house",
            "terrace": "house", "commercial": "office", "office": "office", "retail": "shopping_street", "industrial": "warehouse", "warehouse": "warehouse",
            "parking": "parking_garage", "garage": "parking_garage", "garages": "parking_garage", "train_station": "transit_station", "cruise_terminal": "port",
            "church": "place_of_worship", "synagogue": "place_of_worship", "mosque": "place_of_worship", "school": "school", "university": "university",
            "hospital": "hospital", "museum": "museum", "stadium": "stadium", "government": "government", "civic": "government", "public": "government",
            "fire_station": "fire_station", "supermarket": "market", "hangar": "warehouse", "service": "utility", "lifeguard_tower": "other"}
USE = {"Residential": "apartment_block", "Commercial": "office", "Government": "government", "Education": "school", "Industrial": "warehouse", "Assembly": "theatre", "Agriculture": "other", "Utility and Misc": "utility"}


def kind_of(t):
    if t.get("amenity") in AMENITY: return AMENITY[t["amenity"]]
    if t.get("tourism") in ("hotel", "hostel", "motel", "guest_house"): return "hotel"
    if t.get("tourism") in ("museum", "gallery"): return "museum"
    if t.get("tourism") in ("attraction", "theme_park", "zoo", "aquarium"): return "attraction"
    if t.get("shop") in ("mall", "department_store"): return "shopping_mall"
    if t.get("leisure") == "stadium": return "stadium"
    if t.get("office") in ("government", "diplomatic"): return "government"
    if t.get("man_made") in ("wastewater_plant", "water_works", "storage_tank"): return "utility"
    return BUILDING.get(t.get("building"))


def bare_reading(value, unit, survey):
    """A height tag's metres and how it was read: "tagged" (it names its unit), "unit" (a bare number in the city's
    unit) or "survey" (a bare number a feet city reads as metres, by the survey's word). None for no number."""
    r = reading(value)
    if r is None:
        return None
    n, tagged = r
    if tagged or unit != "feet":
        return metres(value, unit), "tagged" if tagged else "unit"
    if survey and survey > 2:
        ratio = n / survey
        if NEAR_SURVEY[0] <= ratio <= NEAR_SURVEY[1] or survey >= TALL_SURVEY_M and ratio < FEET_RATIO[0]:
            return metres(value, "metres"), "survey"
    return metres(value, "feet"), "unit"


def own_height(tags, survey, inherited, unit, survey_ok=True):
    """A building's height from its own outline's tags and its survey, and where it came from: its height (with its
    storeys where the two disagree by more than half, if the survey takes their side), else its storeys where its survey
    is a parent's or there is none, else the survey, else its storeys. `survey_ok` is false where an inherited survey
    is a sibling tower's."""
    got = bare_reading(tags.get("height"), unit, survey) if tags else None
    levels = storeys(tags.get("building:levels")) if tags else None
    stacked = round(levels * LEVEL_M, 1) if levels else None
    if got and got[0] and got[0] >= 2:
        h, how = got
        source = "osm_feet" if how == "unit" and unit == "feet" else "osm"
        if stacked and min(h, stacked) < .5 * max(h, stacked) and survey and not inherited and abs(math.log(stacked / survey)) < abs(math.log(h / survey)):
            return stacked, "levels", levels, True
        return h, source, levels, bool(stacked and min(h, stacked) < .5 * max(h, stacked))
    if stacked and (inherited or not survey):
        return stacked, "levels", levels, False
    if survey and survey > 0 and (survey_ok or not inherited):
        return round(survey, 1), "usa_structures", levels, bool(stacked and min(survey, stacked) < .5 * max(survey, stacked))
    if stacked:
        return stacked, "levels", levels, False
    return None, None, levels, False


def polygons_of(geom):
    return [g for g in getattr(geom, "geoms", [geom]) if g.geom_type == "Polygon" and not g.is_empty]


def ring_of(poly):
    """A part's outline as the labels keep it: its largest piece's outer ring, a tenth of a metre at a time."""
    best = max(polygons_of(poly), key=lambda p: p.area, default=None)
    if best is None:
        return None
    best = best.simplify(0.2)
    return [[round(x, 1), round(y, 1)] for x, y in best.exterior.coords]


def overlaps(foot_geoms, others):
    """Every footprint each of `others` overlaps and by how much: {other: [(footprint, square metres)]}."""
    out = collections.defaultdict(list)
    if not others or not foot_geoms:
        return out
    feet, them = np.array(foot_geoms, dtype=object), np.array(others, dtype=object)
    o_idx, f_idx = STRtree(feet).query(them, predicate="intersects")
    areas = shapely.area(shapely.intersection(them[o_idx], feet[f_idx]))
    for o, f, a in zip(o_idx.tolist(), f_idx.tolist(), areas.tolist()):
        if a > 0:
            out[o].append((f, a))
    return out


def homes(overlap, areas, least=HOME_SHARE):
    """Each of the others' footprint: the one it overlaps most, where that holds `least` of its area."""
    out = {}
    for o, hits in overlap.items():
        f, a = max(hits, key=lambda h: (h[1], -h[0]))
        if a >= least * areas[o]:
            out[o] = f
    return out


def holder(foot_geoms, tree, x, y):
    """The footprint whose polygon holds the point, the smallest where several do; None where none does."""
    p = Point(x, y)
    held = [i for i in tree.query(p) if foot_geoms[i].covers(p)]
    return min(held, key=lambda i: (foot_geoms[i].area, i)) if held else None


def read_outlines(m, to_map):
    """OpenStreetMap's buildings with their outlines, [(id, polygon, tags)], a relation's id negative: raw/osm/
    buildings.json, or for a city that fetched none the same query answered from its cut (osm_local.py)."""
    path = m.raw / "osm/buildings.json"
    if path.exists():
        elements = json.loads(path.read_text())["elements"]
    else:
        area = m.raw / "osm/area.osm.pbf"
        if not area.exists():
            raise SystemExit(f"labels: neither {path} nor {area}: fetch the osm job first")
        import osm_local
        elements = osm_local.answer(area, ["buildings"])["buildings"]["elements"]
    return shapes_of(elements, to_map, lambda t: "building" in t)


def shapes_of(elements, to_map, wanted):
    out = []
    for el in elements:
        t = el.get("tags", {})
        if not wanted(t):
            continue
        g = el.get("geometry") or []
        if el["type"] == "relation" and el.get("members"):
            area = relation_polygon(el["members"], lambda lon, lat: to_map.transform(lon, lat))
            key = -el["id"]
        elif el["type"] == "way" and len(g) >= 4 and g[0] == g[-1]:
            area = make_valid(Polygon([to_map.transform(q["lon"], q["lat"]) for q in g]))
            key = el["id"]
        else:
            continue
        if area is not None and not area.is_empty and area.area >= SLIVER_M2:
            out.append((key, area, t))
    return out


def main():
    m = Map(sys.argv[1])
    here = m.root / "blocks"
    to_map = Transformer.from_crs(4326, m.crs, always_xy=True)
    unit = m.city.get("height_units") or "metres"
    if unit not in ("metres", "feet"):
        raise SystemExit(f'city.json height_units is {unit!r}: "metres" or "feet"')

    feats = json.loads((m.base / "buildings.geojson").read_text())["features"]
    ids = [f["properties"]["id"] for f in feats]
    props = [f["properties"] for f in feats]
    geoms = [make_valid(shape(f["geometry"])) for f in feats]
    tree = STRtree(geoms)
    # A footprint's centre and area as the build reads them: its largest polygon's outer ring.
    centre = []
    for f in feats:
        g = f["geometry"]
        rings = [p[0] for p in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"])]
        def shoelace(r): return abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(r, r[1:])) / 2)
        r = max(rings, key=shoelace)
        centre.append((sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r), shoelace(r)))
    attrs = {}
    ap = m.base / "buildings_attributes.json"
    if ap.exists():
        raw = json.loads(ap.read_text())
        attrs = {row[0]: dict(zip(raw["fields"], row)) for row in raw["rows"]}
    survey_of = lambda i: float(attrs.get(ids[i], {}).get("HEIGHT") or 0) or None

    outlines = read_outlines(m, to_map)
    outline_at = {key: k for k, (key, _, _) in enumerate(outlines)}
    roofs = {k for k, (_, _, t) in enumerate(outlines) if t.get("building") == "roof"}
    hit = overlaps(geoms, [g for _, g, _ in outlines])
    home = homes(hit, [g.area for _, g, _ in outlines])
    on_foot = collections.defaultdict(list)
    for o, hits in hit.items():
        for f, a in hits:
            on_foot[f].append((o, a))
    homed = collections.defaultdict(list)
    for o, f in home.items():
        homed[f].append(o)
    feature_path = m.raw / "osm/features.json"
    parts = shapes_of(json.loads(feature_path.read_text())["elements"], to_map, lambda t: "building:part" in t and t.get("building:part") != "roof") if feature_path.exists() else []
    part_home = homes(overlaps(geoms, [g for _, g, _ in parts]), [g.area for _, g, _ in parts])
    parts_on = collections.defaultdict(list)
    for p, f in part_home.items():
        parts_on[f].append(p)

    # A piece split from an OpenStreetMap building is that building's alone, wherever another's middle falls.
    linked = {i: outline_at[p["osm_way"]] for i, p in enumerate(props) if p.get("osm_way") is not None and p["osm_way"] in outline_at}
    piece_at = {(p.get("parent"), p["osm_way"]): ids[i] for i, p in enumerate(props) if p.get("osm_way") is not None}

    def own_of(i):
        if i in linked:
            return linked[i]
        area = geoms[i].area or 1
        best = max(((a / area, o) for o, a in on_foot.get(i, []) if o not in roofs), default=(0, None))
        return best[1] if best[0] >= OWN_SHARE else None

    own = [own_of(i) for i in range(len(feats))]
    inherited = [props[i].get("parent") is not None for i in range(len(feats))]
    # Each parent's pieces' own heights from their tags, to tell a sibling tower's survey from the pieces'.
    tagged = collections.defaultdict(list)
    for i in range(len(feats)):
        if inherited[i] and own[i] is not None:
            h = own_height(outlines[own[i]][2], survey_of(i), True, unit)[0]
            if h:
                tagged[props[i]["parent"]].append(h)

    pairs, read = [], collections.Counter()
    labels, out, towering = [], {}, []
    disagree, levels_won = [], 0
    for i in range(len(feats)):
        survey = survey_of(i)
        tags = outlines[own[i]][2] if own[i] is not None else {}
        parent = props[i].get("parent")
        ok = not (inherited[i] and survey and any(h >= TOWER_M and abs(h - survey) <= MATCH * h for h in tagged.get(parent, [])))
        h, source, levels, split = own_height(tags, survey, inherited[i], unit, ok)
        if split:
            disagree.append((ids[i], tags.get("name"), tags.get("height"), levels, survey, source))
            levels_won += source == "levels"
        if tags.get("height") and is_bare(tags["height"]) and survey and survey > 2 and not inherited[i]:
            pairs.append(reading(tags["height"])[0] / survey)
        if tags.get("height") and is_bare(tags["height"]):
            read[bare_reading(tags["height"], unit, survey)[1] + ("" if survey else ", no survey")] += 1
        # The outlines named for it: its own, and where it is no piece of one, those it holds the most of.
        named = [own[i]] if own[i] is not None else []
        if i not in linked:
            named += [o for o in homed.get(i, []) if o != own[i]]
        stood = []
        foot = geoms[i]
        sources = [(parts[p][1], parts[p][2]) for p in parts_on.get(i, [])]
        # An outline raised over the ground (a skybridge) is no volume of this building's, as the split has it.
        if i not in linked:
            sources += [(outlines[o][1], outlines[o][2]) for o in homed.get(i, []) if o != own[i] and o not in roofs and not raised(outlines[o][2], unit)]
        held = []
        for g, t in sources:
            got = bare_reading(t.get("height"), unit, survey)
            ph = got[0] if got and got[0] else (round(storeys(t.get("building:levels")) * LEVEL_M, 1) if storeys(t.get("building:levels")) else None)
            if not ph or ph < 2:
                continue
            clipped = make_valid(g.intersection(foot))
            ring = ring_of(clipped) if clipped.area >= PART_LEAST_M2 else None
            if ring:
                held.append((clipped, ph, t))
        # A part raised over the ground stands from it where the building or a part on the ground reaches its foot: a
        # setback over its podium; one over less (a skybridge over a court) would stand as a column, and is left out.
        for clipped, ph, t in held:
            if raised(t, unit):
                foot_m = metres(t.get("min_height"), unit) or (storeys(t.get("building:min_level")) or 0) * LEVEL_M
                under = max([h or 0] + [q for c, q, u in held if not raised(u, unit) and c.intersection(clipped).area > .5 * clipped.area])
                if under < foot_m - 1:
                    continue
            stood.append({"ring": ring_of(clipped), "height_m": ph, **({"name": t["name"]} if t.get("name") else {})})
        # Parts that all stand at the building's own height stand apart from nothing.
        if all(abs(p["height_m"] - (h or 0)) < PART_STEP_M for p in stood):
            stood = []
        towering += [(ids[i], p["height_m"], survey) for p in stood if survey and p["height_m"] >= 40 and p["height_m"] > 4 * survey]
        labels.append((h, source, levels, named, stood))

    places, loose = [], 0
    uses = collections.defaultdict(collections.Counter)
    tenant = {}
    for el in json.loads((m.raw / "osm/all.json").read_text())["elements"]:
        t = el.get("tags", {}); lat = el.get("lat") or el.get("center", {}).get("lat"); lon = el.get("lon") or el.get("center", {}).get("lon")
        if lat is None or (el["type"] != "node" and "building" in t): continue
        e, n = to_map.transform(lon, lat)
        fid = holder(geoms, tree, e, n) if el["type"] == "node" else None
        k = kind_of(t)
        if fid is not None and (k or t.get("shop") or t.get("amenity") in ("restaurant", "cafe", "bar", "fast_food", "pub")):
            uses[fid][t.get("shop") and "shop" or t.get("amenity") or k] += 1
            if k in ("fire_station", "police_station", "city_hall", "courthouse", "library", "hospital", "school", "university", "museum", "place_of_worship", "theatre", "hotel", "stadium", "convention_center") and centre[fid][2] < 4000:
                tenant[fid] = (k, t.get("name"))
            continue
        if "building" in t: continue
        # A board with its words mapped, standing on posts by a road: a welcome sign, a roadside sign.
        board = el["type"] == "node" and t.get("inscription") and (t.get("information") == "board" or t.get("advertising") == "board" or t.get("man_made") == "advertising")
        what = (board and "board") or (t.get("leisure") in ("park", "garden", "marina", "golf_course", "stadium", "beach_resort", "dog_park") and t["leisure"]) or (t.get("natural") == "beach" and "beach") or \
               (t.get("man_made") in ("bridge", "pier", "tower", "crane", "breakwater", "storage_tank", "wastewater_plant") and t["man_made"]) or ("bridge" in t and "bridge") or \
               (t.get("historic") and "monument") or (t.get("tourism") in ("artwork", "attraction", "viewpoint", "museum") and t["tourism"]) or (t.get("amenity") == "fountain" and "fountain") or \
               (t.get("place") and t["place"]) or (t.get("railway") == "station" and "station") or (t.get("public_transport") == "station" and "station") or (k and k)
        if what and (t.get("name") or what in ("pier", "crane", "bridge", "storage_tank")):
            fid = holder(geoms, tree, e, n) if el["type"] == "node" else None
            places.append({"name": t.get("name"), "kind": what, "e": round(e, 1), "n": round(n, 1), "lat": lat, "lon": lon, "in_footprint": ids[fid] if fid is not None else None})
            if what == "board" and re.fullmatch(r"\d+(\.\d+)?", t.get("direction", "")): places[-1]["facing"] = float(t["direction"]) % 360
    loose = sum(1 for o in range(len(outlines)) if o not in home)

    # OpenStreetMap heights with no unit are metres by its rules, but imports have brought in feet (Tampa's): a city
    # records which (city.json height_units), and the survey's ratio to them at the median only checks it.
    ratios = sorted(pairs)
    median_ratio = ratios[len(ratios) // 2] if ratios else None
    evidence = median_ratio is not None and FEET_RATIO[0] <= median_ratio <= FEET_RATIO[1]
    recorded = m.city.get("height_units")
    if recorded is not None and len(pairs) >= 200 and evidence != (recorded == "feet"):
        raise SystemExit(f"labels: city.json says bare OpenStreetMap heights are in {recorded}, but {len(pairs)} of them run {median_ratio:.2f} times USA Structures' at the median; look, then set height_units")
    if recorded is None: print(f'labels: bare heights read as metres; {len(pairs)} beside the survey run {median_ratio and round(median_ratio, 2)} times it at the median; set "height_units" in city.json to keep it')
    # In a metres city a bare height that runs as feet would against the survey is told, never turned.
    look_like_feet = sum(1 for r in ratios if FEET_RATIO[0] <= r <= FEET_RATIO[1]) if unit == "metres" else 0
    (here / "height-units.json").write_text(json.dumps({
        "unit": unit, "bare_heights_beside_usa_structures": len(pairs), "median_ratio": median_ratio and round(median_ratio, 3),
        "quartiles": [round(ratios[len(ratios) * q // 4], 3) for q in (1, 3)] if ratios else None,
        "read": dict(sorted(read.items())), "in_metres_city_running_as_feet": look_like_feet,
        "heights_and_storeys_apart": len(disagree), "storeys_taken": levels_won,
        "rule": f"bare heights are {unit}" + (f"; in metres where the survey measured the building {TALL_SURVEY_M} m or taller and the number is under {FEET_RATIO[0]} times its height, or within {NEAR_SURVEY[0]} to {NEAR_SURVEY[1]} times it" if unit == "feet" else "")}, indent=1) + "\n")
    print(f"height units: {unit}; {len(pairs)} bare OpenStreetMap heights beside USA Structures, median ratio {median_ratio and round(median_ratio, 2)}; read: {dict(sorted(read.items()))}" + (f"; {look_like_feet} run as feet would, left as metres" if unit == "metres" else ""))
    print(f"heights and storeys more than half apart: {len(disagree)}, storeys taken for {levels_won}: " + "; ".join(f"{fid} {name or '-'} height {hh} storeys {lv} survey {sv} took {src}" for fid, name, hh, lv, sv, src in disagree[:6]))
    # A part far over what the survey measured of its footprint may be a mistake of the map's: heights.json corrects one.
    towering.sort(key=lambda r: -r[1])
    print(f"parts over four times their footprint's survey, 40 m or more: {len(towering)}: " + "; ".join(f"{fid} {ph} m over {sv}" for fid, ph, sv in towering[:6]))

    host_of = {i: piece_at.get((props[i].get("parent"), props[i]["host"])) for i in range(len(feats)) if props[i].get("host") is not None}
    for i, (h, source, levels, named, stood) in enumerate(labels):
        fid = ids[i]
        a = attrs.get(fid, {})
        names, kinds, address = [], collections.Counter(), None
        for o in named:
            t = outlines[o][2]
            if t.get("name"): names.append(t["name"])
            if kind_of(t): kinds[kind_of(t)] += 3
            if not address and t.get("addr:housenumber") and t.get("addr:street"): address = t["addr:housenumber"] + " " + t["addr:street"]
        if not names and props[i].get("host") in outline_at and outlines[outline_at[props[i]["host"]]][2].get("name"):
            names.append(outlines[outline_at[props[i]["host"]]][2]["name"])
        use = a.get("OCC_CLS")
        kind = kinds.most_common(1)[0][0] if kinds else None
        names = [nm for nm, _ in collections.Counter(names).most_common(3)]
        if i in tenant and not kind and not names: kind, names = tenant[i][0], [tenant[i][1]] if tenant[i][1] else []
        if not kind: kind = USE.get(use)
        top = max([h or 0] + [p["height_m"] for p in stood]) or None
        if top and top >= 60 and kind in (None, "apartment_block", "office", "house"):
            kind = "tower_office" if kind == "office" or use == "Commercial" else "tower_residential" if kind in ("apartment_block", "house") or use == "Residential" else "tower"
        row = {"name": names[0] if names else None, "also": names[1:], "kind": kind, "height_m": top, "height_from": source if top == h else "osm", "use": use, "primary_use": a.get("PRIM_OCC"),
               "levels": int(levels) if levels and levels == int(levels) else levels, "address": address, "uses": dict(uses[i].most_common(6)), "area_m2": round(centre[i][2]),
               "e": round(centre[i][0], 1), "n": round(centre[i][1], 1)}
        if stood:
            row["parts"] = stood
            row["rest_m"] = h
        # A piece of a split footprint stands in its own outline; a tower drawn in another building stands on its floor.
        if inherited[i] and i in linked:
            row["outline"] = True
        if host_of.get(i) is not None and host_of[i] != fid:
            row["host"] = host_of[i]
        polys = polygons_of(geoms[i])
        if len(polys) > 1:
            row["polygons"] = []
            for g in polys:
                best = max(((shapely.area(shapely.intersection(outlines[o][1], g)) / (g.area or 1), o) for o, _ in on_foot.get(i, []) if o not in roofs), default=(0, None))
                ph = own_height(outlines[best[1]][2], survey_of(i), inherited[i], unit)[0] if best[0] >= OWN_SHARE else None
                inside = [p["height_m"] for p in stood if g.covers(Polygon(p["ring"]).representative_point())]
                row["polygons"].append({"height_m": max([ph or h or 0] + inside) or None, "rest_m": ph or h})
        out[str(fid)] = row

    # Reviewed corrections survive a fresh geographic join, a new download and a new cut: each names its building by a point
    # in it (the city's heights.json, which tools/maps/city.ts copies here), never a footprint id, which a download renumbers.
    corrections_path = here / "heights.authored.json"
    if corrections_path.exists():
        west, south, east, north = m.b
        corrections = json.loads(corrections_path.read_text())
        kept = 0
        for correction in corrections:
            e, n = to_map.transform(correction["at"][0], correction["at"][1])
            # A correction of a building another cut holds is that cut's: only one inside this frame must find its building.
            if not (west <= e <= east and south <= n <= north): continue
            i = holder(geoms, tree, e, n)
            if i is None: raise ValueError(f"heights.json: no footprint holds {correction['name']} {correction['at']}")
            row = out[str(ids[i])]
            if correction.get("part"):
                # A reviewed part: the least part holding the point takes the height, and its building stands to its tallest part.
                held = sorted((Polygon(p["ring"]).area, k) for k, p in enumerate(row.get("parts") or []) if Polygon(p["ring"]).covers(Point(e, n)))
                if not held: raise ValueError(f"heights.json: no part of {correction['name']} holds {correction['at']}")
                if row.get("polygons"): raise ValueError(f"heights.json: {correction['name']} stands in polygons of their own heights: correct the building")
                lv = correction["set"].get("levels")
                row["parts"][held[0][1]]["height_m"] = correction["set"].get("height_m") or round(lv * LEVEL_M, 1)
                row["height_m"] = max([row.get("rest_m") or 0] + [p["height_m"] or 0 for p in row["parts"]]) or None
                kept += 1
                continue
            was = row["height_m"]
            row.update(correction["set"])
            # Reviewed storeys stand where the height kept disagrees with them by more than half.
            lv = correction["set"].get("levels")
            if lv and "height_m" not in correction["set"] and (not row["height_m"] or min(row["height_m"], lv * LEVEL_M) < .5 * max(row["height_m"], lv * LEVEL_M)):
                row["height_m"], row["height_from"] = round(lv * LEVEL_M, 1), "reviewed_levels"
            # A reviewed height is the building's: its parts' own heights give way to it.
            if "height_m" in correction["set"] or row["height_m"] != was:
                row.pop("parts", None); row.pop("rest_m", None); row.pop("polygons", None)
            kept += 1
        print(f"heights: {kept} reviewed corrections set, of {len(corrections)}")
    (here / "labels.json").write_text(json.dumps(out, indent=0, ensure_ascii=False))
    (here / "places.json").write_text(json.dumps(places, indent=0, ensure_ascii=False))

    N = len(out); c = lambda f: sum(1 for v in out.values() if f(v))
    print(N, "footprints;", sum(1 for _, _, _, named, _ in labels if named), "matched to an OpenStreetMap building;", loose, "OSM buildings fell on none of ours")
    print("with a kind:", c(lambda v: v["kind"]), "| a height:", c(lambda v: v["height_m"]), "(osm %d, osm_feet %d, levels %d, survey %d)" % (c(lambda v: v["height_from"] == "osm"), c(lambda v: v["height_from"] == "osm_feet"), c(lambda v: v["height_from"] == "levels"), c(lambda v: v["height_from"] == "usa_structures")),
          "| a name:", c(lambda v: v["name"]), "| an address:", c(lambda v: v["address"]), "| storeys:", c(lambda v: v["levels"]))
    print("with parts:", c(lambda v: v.get("parts")), "(%d parts)" % sum(len(v.get("parts", [])) for v in out.values()), "| in their own outline:", c(lambda v: v.get("outline")), "| standing in a host:", c(lambda v: v.get("host")), "| of several polygons:", c(lambda v: v.get("polygons")))
    print("no kind and no height:", c(lambda v: not v["kind"] and not v["height_m"]))
    print("kinds:", collections.Counter(v["kind"] for v in out.values()).most_common(30))
    print("places that are not buildings:", len(places), collections.Counter(p["kind"] for p in places).most_common(20))
    tall = sorted((v for v in out.values() if v["height_m"]), key=lambda v: -v["height_m"])[:14]
    print("tallest:"); [print("  %6.1f m  %-44s %-18s %s" % (v["height_m"], (v["name"] or "-")[:44], v["kind"], v["address"] or "")) for v in tall]
    for k in ("fire_station", "police_station", "city_hall", "courthouse", "stadium", "arena", "shopping_mall", "hospital", "museum", "library", "convention_center", "post_office", "university"):
        print(k + ":", "; ".join(sorted({v["name"] for v in out.values() if v["kind"] == k and v["name"]}))[:330] or "-")


if __name__ == "__main__":
    main()
