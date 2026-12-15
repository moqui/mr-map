"""Resolve unnamed thermal sites with nearby Overture place records.

Pass a GeoJSON FeatureCollection of thermal sites and a local cache directory.
Install pmtiles and mapbox-vector-tile. No geocoder or user queries are used.
"""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from urllib.request import urlopen, Request
import gzip
import json
import math
import sys

from mapbox_vector_tile import decode
from pmtiles.reader import Reader

release = "2026-11-18.0"
url = f"https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/{release}/places.pmtiles"
cache = Path(sys.argv[2]) / release
cache.mkdir(parents=True, exist_ok=True)
n = 16384


@lru_cache(64)
def read(offset, size):
    request = Request(url, headers={"Range": f"bytes={offset}-{offset+size-1}"})
    with urlopen(request, timeout=20) as response:
        if response.status != 206:
            raise ValueError("Expected a byte range")
        return response.read()


reader = Reader(read)


def records(tile):
    x, y = tile
    file = cache / f"{x}-{y}.pbf"
    if not file.exists():
        file.write_bytes(reader.get(14, x, y) or b"")
    if not file.stat().st_size:
        return []
    layer = decode(gzip.decompress(file.read_bytes()))["place"]
    result = []
    for row in layer["features"]:
        data = row["properties"]
        name = data.get("@name", "")
        if not name or data.get("operating_status") == "permanently_closed":
            continue
        if data.get("basic_category") not in ("hot_springs", "hot_spring", "thermal_spring", "onsen"):
            continue
        u, v = row["geometry"]["coordinates"]
        lon = (x+u/layer["extent"])*360/n-180
        lat = math.degrees(math.atan(math.sinh(math.pi*(1-2*(y+1-v/layer["extent"])/n))))
        address = (json.loads(data.get("addresses") or "[]") or [{}])[0]
        result.append([round(lon, 6), round(lat, 6), name, (address.get("region") or "").split("-")[-1],
                       address.get("country") or ""])
    return result


tiles = set()
for item in json.loads(Path(sys.argv[1]).read_text())["features"]:
    if item["geometry"]["type"] != "Point" or not item["properties"].get("name","").lower().startswith("unnamed"):
        continue
    x, y = item["geometry"]["coordinates"]
    tiles.add((int((x+180)*n/360), int((1-math.asinh(math.tan(math.radians(y)))/math.pi)*n/2)))
with ThreadPoolExecutor(max_workers=4) as pool:
    extra = [row for group in pool.map(records, sorted(tiles)) for row in group]
path = Path(__file__).resolve().parents[1]/"offline"/"springs.json"
sites = json.loads(path.read_text())
for row in extra:
    lon, lat, name, *_ = row
    if not any(abs(x-lon)<.001 and abs(y-lat)<.001 and title.casefold()==name.casefold() for x,y,title,*_ in sites):
        sites.append(row)
path.write_text(json.dumps(sorted(sites), separators=(",", ":"), ensure_ascii=False))
print(len(tiles), "tiles,", len(extra), "records,", len(sites), "total")
