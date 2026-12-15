"""Build a compact offline directory from an AllThePlaces output.zip (CC0)."""
import json
import sys
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile

categories = {"electronics", "computer", "outdoor", "sports", "bicycle", "department_store", "wholesale"}
groups = defaultdict(set)
with ZipFile(sys.argv[1]) as archive:
    for member in sorted(archive.namelist()):
        if not member.endswith(".geojson"):
            continue
        with archive.open(member) as src:
            # Each spider targets one chain. Skip unrelated datasets before expanding them.
            first = src.read(8192)
            if not any(('"shop": "' + kind + '"').encode() in first for kind in categories):
                continue
            for line in (first + src.read()).splitlines():
                if not line.startswith(b'{"type": "Feature",'):
                    continue
                feature = json.loads(line.rstrip(b","))
                p = feature["properties"]
                kind = p.get("shop")
                geometry = feature.get("geometry") or {}
                if kind not in categories or geometry.get("type") != "Point":
                    continue
                name = p.get("brand") or p.get("short_name") or p.get("name")
                if not name or not p.get("brand:wikidata"):
                    continue
                lon, lat = geometry["coordinates"][:2]
                if not (-90 < lat < 90 and -180 <= lon <= 180 and (lon or lat)):
                    continue
                town, state, country, street, branch = (str(p.get(k) or "").strip() for k in
                    ("addr:city", "addr:state", "addr:country", "addr:street_address", "branch"))
                if not town and not street:
                    continue
                if branch.casefold() == name.casefold():
                    branch = ""
                groups[name, kind.replace("_", " ")].add((round(lat,6),round(lon,6),town,state,country,street,branch))

rows = [[name, kind, sorted(stores)] for (name,kind),stores in sorted(groups.items()) if len(stores)>=2]
print(len(rows), "brands and categories,", sum(len(g[2]) for g in rows), "branches")
target = Path(__file__).resolve().parents[1] / "offline" / "retail.json"
target.write_text(json.dumps(rows,ensure_ascii=False,separators=(",",":"))+"\n")
