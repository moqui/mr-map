"""Build the offline overview from Natural Earth public domain data with Python 3."""
import json
import sys
from pathlib import Path
from urllib.request import urlretrieve

cache = Path(sys.argv[1])
cache.mkdir(parents=True, exist_ok=True)
source = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/"


def features(name):
    path = cache / (name + ".json")
    if not path.exists():
        urlretrieve(source + "ne_" + name + ".geojson", path)
    return json.loads(path.read_text())["features"]


def line(points):
    coords = [(round(x, 3), round(y, 3)) for x, y in points]
    xs, ys = zip(*coords)
    return [min(xs), min(ys), max(xs), max(ys), coords]


land, borders, cities = [], [], []
for item in features("50m_admin_0_countries"):
    geom = item["geometry"]
    parts = geom["coordinates"]
    for polygon in ([parts] if geom["type"] == "Polygon" else parts):
        land.append([line(ring) for ring in polygon])
for item in features("50m_admin_1_states_provinces_lines"):
    geom = item["geometry"]
    parts = geom["coordinates"]
    for segment in ([parts] if geom["type"] == "LineString" else parts):
        borders.append(line(segment))
for item in features("10m_populated_places_simple"):
    props = item["properties"]
    x, y = item["geometry"]["coordinates"]
    cities.append([round(x, 4), round(y, 4), props["name"], props["adm1name"], props["iso_a2"], props["scalerank"]])
cities.sort(key=lambda item: item[-1])
# Natural Earth omits smaller municipalities. Keep its label priority on the overview.
from zipfile import ZipFile
from io import TextIOWrapper
from csv import DictReader
import re

gazetteer = cache / "cities.zip"
if not gazetteer.exists():
    urlretrieve("https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_place_national.zip", gazetteer)
with ZipFile(gazetteer) as archive:
    with archive.open(archive.namelist()[0]) as source_file:
        rows = DictReader(TextIOWrapper(source_file, encoding="utf-8"), delimiter="\t")
        rows.fieldnames = [key.strip() for key in rows.fieldnames]
        for row in rows:
            name = re.sub(r" (city|town|village|CDP|borough|municipality)$", "", row["NAME"])
            cities.append([round(float(row["INTPTLONG"]), 5), round(float(row["INTPTLAT"]), 5), name, row["USPS"], "US", 20])
out = Path(__file__).resolve().parents[1] / "offline" / "overview.json"
out.write_text(json.dumps(dict(land=land, borders=borders, cities=cities), separators=(",", ":"), ensure_ascii=False))
