"""Refresh the offline spring index from GeoNames allCountries.zip and NOAA NCEI-thermal-springs.xlsx."""
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET
import json
import re
import sys

sites = []
with ZipFile(sys.argv[1]) as archive, archive.open("allCountries.txt") as rows:
    for line in rows:
        if b"\tSPN" not in line:
            continue
        _, name, ascii_name, _, lat, lon, _, code, country, _, admin, *_ = line.decode().split("\t")
        if code == "SPNT" or (code.startswith("SPNG") and re.search(
                r"hot springs?|thermal springs?|onsen|hot sulphur|aguas termales", ascii_name, re.I)):
            sites.append([float(lon), float(lat), name, admin if country=="US" else country, country])
with ZipFile(sys.argv[2]) as z:
    strings = ["".join(x.itertext()) for x in ET.fromstring(z.read("xl/sharedStrings.xml"))]
    for row in ET.fromstring(z.read("xl/worksheets/sheet1.xml")).findall(".//{*}row"):
        if int(row.get("r")) < 6:
            continue
        fields = {}
        for cell in row.findall("{*}c"):
            v = cell.findtext("{*}v")
            if v:
                fields[cell.get("r")[0]] = strings[int(v)] if cell.get("t") == "s" else v
        if not {"C", "E", "G"} <= fields.keys():
            continue
        lon, lat = float(fields["E"]), float(fields["C"])
        name = fields["G"].title()
        if name.lower() in ("null", "unnamed"):
            name = "Thermal spring"
        if not any(abs(x-lon)<.001 and abs(y-lat)<.001 and label.casefold()==name.casefold()
                   for x,y,label,*_ in sites):
            sites.append([lon, lat, name, fields["A"], "US"])
assert all(-180<=x<=180 and -90<=y<=90 for x,y,*_ in sites)
out = Path(__file__).resolve().parents[1] / "offline" / "springs.json"
out.write_text(json.dumps(sorted(sites), separators=(",", ":"), ensure_ascii=False))
print(len(sites), "thermal spring records")
