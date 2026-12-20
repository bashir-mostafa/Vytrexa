"""Demo geography, not official health boundaries.
UNCS / UNOCHA / OCHA ROSC 2017 via geoBoundaries SYR-ADM2-27442178
https://github.com/wmgeolab/geoBoundaries/tree/main/releaseData/gbOpen/SYR/ADM2
CC BY 3.0 IGO https://creativecommons.org/licenses/by/3.0/igo/
Simplified polygons keyed by shapeName, compressed and labelled in Arabic.
"""
import gzip
import json
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def districts():
    labels = json.loads(Path(__file__).with_name('syria_districts.json').read_text('utf8'))
    with gzip.open(Path(__file__).with_name('syria_adm2.json.gz')) as stream:
        shapes = json.load(stream)
    result = {}
    for key, (area, name) in labels.items():
        shape = shapes[key]
        coords = shape['coordinates']
        polygons = [coords] if shape['type'] == 'Polygon' else coords
        result.setdefault(area, {})['منطقة ' + name] = polygons
    return result


def spans(polygon, lat):
    # Even-odd scanline includes holes.
    xs = sorted(x + (lat-y)*(u-x)/(v-y)
                for ring in polygon
                for (x, y), (u, v) in zip(ring, ring[1:])
                if (y > lat) != (v > lat))
    return zip(xs[::2], xs[1::2])


def locate(area, lat, lon):
    matches = [name for name, polygons in districts().get(area, {}).items()
               if any(left < lon < right for polygon in polygons
                      for left, right in spans(polygon, lat))]
    return matches[0] if len(matches) == 1 else None


@lru_cache(maxsize=1)
def district_centers():
    centers = {}
    for area, entries in districts().items():
        for name, polygons in entries.items():
            candidates = []
            for polygon in polygons:
                ys = [y for _, y in polygon[0]]
                lat = (min(ys) + max(ys)) / 2
                for left, right in spans(polygon, lat):
                    candidates.append((right-left, lat, (left+right)/2))
            if candidates:
                centers[area, name] = max(candidates)[1:]
    return centers

