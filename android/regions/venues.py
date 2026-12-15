"""Build starter business indexes from Overture Places using pmtiles and mapbox-vector-tile."""
import functools
import gzip
import json
import math
from pathlib import Path
from urllib.request import Request, urlopen

from mapbox_vector_tile import decode
from pmtiles.reader import Reader

root = Path(__file__).resolve().parents[1] / "offline"
url = "https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/places.pmtiles"


@functools.lru_cache(64)
def read(offset, length):
    request = Request(url, headers={"Range": f"bytes={offset}-{offset+length-1}"})
    with urlopen(request, timeout=20) as response:
        if response.status != 206:
            raise ValueError("Expected a byte range")
        return response.read()


reader = Reader(read)
n = 2**14
venues = {}
for pack in sorted(root.glob("*-walk.json")):
    west, south, east, north = json.loads(pack.read_text())["region"]["bounds"]
    cx = int(((west+east)/2+180)*n/360)
    cy = int((1-math.asinh(math.tan(math.radians((south+north)/2)))/math.pi)*n/2)
    for x in range(cx-2, cx+3):
        for y in range(cy-2, cy+3):
            data = reader.get(14, x, y)
            if not data:
                continue
            layer = decode(gzip.decompress(data))["place"]
            for feature in layer["features"]:
                p = feature["properties"]
                if not p.get("@name") or p.get("operating_status") == "permanently_closed":
                    continue
                addresses = json.loads(p.get("addresses") or "[]") or []
                if not addresses or not addresses[0].get("locality"):
                    continue
                u, v = feature["geometry"]["coordinates"]
                lon = (x+u/layer["extent"])*360/n-180
                lat = math.degrees(math.atan(math.sinh(math.pi*(1-2*(y+1-v/layer["extent"])/n))))
                a = addresses[0]
                venues[p["id"]] = [p["@name"], p.get("basic_category","place").replace("_"," "),
                                   round(lat,6), round(lon,6), a["locality"], a.get("region","").split("-")[-1],
                                   a.get("freeform","")]
    print(pack.name, len(venues), flush=True)
(root/"venues.json").write_text(json.dumps(sorted(venues.values()), separators=(",",":"))+"\n")
