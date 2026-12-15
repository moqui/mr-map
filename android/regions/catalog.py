"""Generate the offline download index from Organic Maps text sources.

Check out https://github.com/organicmaps/organicmaps at REVISION.
Run python3 android/regions/catalog.py /path/to/organicmaps.
The generated bounding-box database is available under ODbL 1.0.
"""

import json
import math
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

REVISION = "d62f5b00496b7739591c6029013254de50036437"
SOURCE = "https://github.com/organicmaps/organicmaps/tree/" + REVISION
ROOT = Path(sys.argv[1]).resolve()
DATA = ROOT / "data"
OUTPUT = Path(__file__).resolve().parents[1] / "offline"


def git(*args):
    return subprocess.check_output(["git", "-C", ROOT, *args], text=True).strip()


if git("rev-parse", "HEAD") != REVISION or git(
    "status", "--porcelain", "--", "data/borders", "data/countries.json",
    "data/countries-strings/en.json", "LICENSES", ".reuse/dep5", "NOTICE"
):
    raise SystemExit("Use a clean Organic Maps source tree at " + REVISION)

labels = json.loads((DATA / "countries-strings/en.json/localize.json").read_text(encoding="utf-8"))
labels.update({"Countries": "World", "United States of America": "United States"})


def box(points):
    x, y = zip(*points)
    # Round outwards so no part of the source polygon falls outside the download.
    return [max(-180, math.floor(min(x)*1e5)/1e5), max(-90, math.floor(min(y)*1e5)/1e5),
            min(180, math.ceil(max(x)*1e5)/1e5), min(90, math.ceil(max(y)*1e5)/1e5)]


@lru_cache(maxsize=None)
def bounds(key):
    # Polygon headers and ring indices have no coordinates. A ring can have holes.
    path = DATA / "borders" / (key + ".poly")
    points = []
    with path.open("rb") as source:
        next(source)
        for line in source:
            pair = line.split()
            if len(pair) == 2:
                points.append((float(pair[0]), float(pair[1])))
    west, south, east, north = box(points)
    if not west < east or not south < north:
        raise ValueError("Invalid region: " + key)
    # Split date-line territories so neither half requests a world-spanning rectangle.
    if key == "Antarctica":
        # One ring spans every longitude, including the prime meridian.
        return [[west, south, 0, north], [0, south, east, north]]
    if east-west > 180:
        return [box([p for p in points if p[0] < 0]), box([p for p in points if p[0] >= 0])]
    return [[west, south, east, north]]


def region(node, parent=""):
    key = node["id"]
    name = labels.get(key, key.replace("_", " "))
    if name.startswith(parent + " — "):
        name = name[len(parent)+3:]
    if "g" in node:
        children = [region(child, name) for child in node["g"] if child["id"] not in {"World", "WorldCoasts"}]
        return {"name": name, "children": sorted(children, key=lambda item: item["name"].casefold())}
    boxes = bounds(key)
    if len(boxes) == 1:
        return {"name": name, "id": key, "bounds": boxes[0]}
    return {"name": name, "children": [
        {"name": side, "id": key + ":" + side, "bounds": b}
        for side, b in zip(("West", "East"), boxes)
    ]}


source = json.loads((DATA / "countries.json").read_text(encoding="utf-8"))
catalog = region(source)
notices = f"""Download catalog

Map data © OpenStreetMap contributors and the Organic Maps Project.
https://www.openstreetmap.org/copyright
https://organicmaps.app

Source tree {SOURCE}
Country index version {source['v']}. See .reuse/dep5 for the source file licenses.

The region tree and English names use data/countries.json and
data/countries-strings/en.json/localize.json under Apache 2.0.
We shortened redundant names and sorted the tree for browsing.

The separate catalog.json database is available under ODbL 1.0.
We reduced the text polygons in data/borders to outward-rounded bounding boxes.
Date-line regions have separate western and eastern boxes.
These boxes can overlap. They indicate the search area for each download.
Map features come from Overture. No compiled Organic Maps files are included.

Rebuild with android/regions/catalog.py from the public source distribution.

"""
for filename in ("NOTICE", "LICENSES/Apache-2.0.txt", "LICENSES/ODbL-1.0.txt"):
    notices += filename + "\n\n" + (ROOT / filename).read_text(encoding="utf-8") + "\n\n"
(OUTPUT / "catalog-notices.txt").write_text(notices.rstrip() + "\n", encoding="utf-8")
(OUTPUT / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
print(len(catalog["children"]), "top-level areas,", bounds.cache_info().currsize, "distinct source polygons")
