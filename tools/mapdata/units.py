"""Heights and storeys as OpenStreetMap tags them, read once for every stage that reads them (split.py, labels.py,
ways.py): a number with its unit in metres, and a bare number in the unit a city records its bare heights in
(city.json height_units, "metres" or "feet")."""
import re

# Metres a mapped storey stands, to read a height from its levels. The ruins lay theirs 4 m tall
# (shared/world/buildings.ts STOREY), so a building's height, not its count of storeys, is what a city keeps.
LEVEL_M = 3.5
FOOT_M = 0.3048
INCH_M = 0.0254

_NUMBER = r'(\d+(?:[.,]\d+)?|[.,]\d+)'
_FEET_INCHES = re.compile(r'\s*' + _NUMBER + r"\s*(?:'|ft\.?|feet|foot)\s*" + _NUMBER + r'\s*(?:"|\'\'|in\.?|inch|inches)?\s*$', re.I)
_VALUE = re.compile(r'\s*' + _NUMBER + r"\s*(metres|metre|meters|meter|m|cm|km|ft\.?|feet|foot|'|mi)?(?![a-z])", re.I)
_FEET = ('ft', 'ft.', 'feet', 'foot', "'")


def number(text):
    """A number as tagged: a decimal point or comma; a comma before three digits groups thousands."""
    if re.fullmatch(r'\d{1,3}(?:,\d{3})+', text):
        return float(text.replace(',', ''))
    return float(text.replace(',', '.'))


def reading(value):
    """What a height tag says, as (number, unit): the unit 'm', 'ft' or None for a bare number. Of several values
    ("15.14;14.27") the first; feet and inches ("12'6\"") are feet. None where it says no number."""
    if not value or not isinstance(value, str):
        return None
    first = value.split(';')[0]
    fi = _FEET_INCHES.match(first)
    if fi:
        return number(fi.group(1)) + number(fi.group(2)) / 12, 'ft'
    m = _VALUE.match(first)
    if not m:
        return None
    n, unit = number(m.group(1)), (m.group(2) or '').lower()
    if unit in ('cm',):
        return n / 100, 'm'
    if unit in ('km',):
        return n * 1000, 'm'
    if unit in ('mi',):
        return None
    if unit in _FEET:
        return n, 'ft'
    if unit:
        return n, 'm'
    # A number with something after it that is no unit ("30 approx", "10-12"): its first number, as a bare one.
    return n, None


def metres(value, bare='metres'):
    """The metres a height tag gives, to a tenth, or None: a bare number is in `bare` ("metres" or "feet")."""
    r = reading(value)
    if r is None:
        return None
    n, unit = r
    feet = unit == 'ft' or unit is None and bare == 'feet'
    return round(n * FOOT_M if feet else n, 1)


def is_bare(value):
    """Whether a height tag is a number with no unit."""
    r = reading(value)
    return r is not None and r[1] is None


def storeys(value):
    """The storeys building:levels gives ("12", "3.5", "12;13"), or None where it gives no positive number."""
    if not value or not isinstance(value, str):
        return None
    m = re.match(r'\s*(\d+(?:\.\d+)?)\s*(?:;|$)', value)
    if not m:
        return None
    n = float(m.group(1))
    return n if n > 0 else None


def tagged_height(tags, bare='metres'):
    """A building's or a part's height from its tags: its height, else its storeys at LEVEL_M; None for neither."""
    h = metres(tags.get('height'), bare)
    if h:
        return h
    n = storeys(tags.get('building:levels'))
    return round(n * LEVEL_M, 1) if n else None


def raised(tags, bare='metres'):
    """Whether a building or a part starts above the ground: a min_height over 0 or a building:min_level over 0."""
    return (metres(tags.get('min_height'), bare) or 0) > 0 or (storeys(tags.get('building:min_level')) or 0) > 0
